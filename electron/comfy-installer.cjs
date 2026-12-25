'use strict';

/**
 * ComfyUI from-scratch installer.
 *
 * The launcher already manages an existing ComfyUI install; this closes the
 * gap of *creating* one. The produced layout is the one `environment.cjs` and
 * `ipc/comfy.cjs` can run without further setup:
 *
 *   <targetDir>/ComfyUI/                git clone of the upstream repo
 *   <targetDir>/ComfyUI/.venv/          a venv created from a base interpreter
 *   <targetDir>/ComfyUI/.venv/Scripts/python.exe
 *
 * On success the caller persists `comfyDir = targetDir` and
 * `pythonPath = <venv python>` into the settings, so the very next "start"
 * finds a usable environment.
 *
 * Design notes worth keeping:
 *   - Everything is staged and cancellable. A blocked direct connection stays
 *     silent; the idle timeout separates "slow" from "dead", and the mirror
 *     candidate list is walked in order (user mirror → accelerators → direct).
 *   - torch/torchvision are *not* excluded: ComfyUI's own requirements pin
 *     them, and the pip mirror the user configured is honoured. This is heavy
 *     on a CUDA box (several GB) but it is the real dependency set.
 */

const path = require('path');
const fs = require('fs');

const COMFY_REPO = 'https://github.com/comfyanonymous/ComfyUI.git';
const { ACCELERATOR_HOSTS, removeDirQuiet } = require('./shared-util.cjs');

const DEFAULT_PYPI_MIRROR = 'https://pypi.tuna.tsinghua.edu.cn/simple';

// Phase progress ceiling map (percentages are a smooth UX guide, not exact).
const PHASE = {
    preflight: 0,
    clone: 5,
    venv: 45,
    deps: 55,
    finalize: 95
};

const { fail, isDir, isFile, firstLine, run, detectBasePython } = require('./comfy-installer-runner.cjs');

/** Ordered clone sources for the ComfyUI repo. */
function cloneCandidates(settings) {
    const useMirror = Boolean(settings && (settings.useGithubMirror || settings.useGitHubProxy));
    const configured =
        useMirror && settings.githubMirrorUrl
            ? `${String(settings.githubMirrorUrl).replace(/\/$/, '')}/${COMFY_REPO}`
            : '';
    const accelerated = [];
    if (configured) accelerated.push(configured);
    for (const host of ACCELERATOR_HOSTS) accelerated.push(`${host.replace(/\/$/, '')}/${COMFY_REPO}`);
    // Direct origin goes first when no mirror is requested, otherwise last.
    return useMirror ? [...accelerated, COMFY_REPO] : [COMFY_REPO, ...accelerated];
}

/**
 * Validate a target directory before installing. Returns a plan describing
 * whether the folder is fresh, reusable, or must be refused.
 */
function preflightTarget(targetDir) {
    const resolved = path.resolve(targetDir);
    const exists = isDir(fs, resolved);
    if (!exists) {
        // An existing FILE at the target would otherwise pass as "fresh" and blow
        // up later with a raw EEXIST from mkdirSync.
        if (fs.existsSync(resolved))
            return {
                ok: false,
                code: 'TARGET_NOT_DIRECTORY',
                message: `目标路径不是文件夹：${resolved}`
            };
        return { ok: true, state: 'fresh', targetDir: resolved };
    }
    let entries = [];
    try {
        entries = fs.readdirSync(resolved);
    } catch (error) {
        return { ok: false, code: 'TARGET_UNREADABLE', message: error.message };
    }
    // A folder that is already a managed ComfyUI root is refused here; the user
    // should point at a new location or use the version switch on the existing one.
    if (entries.length === 0) return { ok: true, state: 'empty', targetDir: resolved };
    return {
        ok: false,
        code: 'TARGET_NOT_EMPTY',
        message: `目标目录非空：${resolved}`,
        entries: entries.slice(0, 12)
    };
}

/**
 * Install ComfyUI into targetDir. Progress is delivered via onProgress and
 * onLog; pass a mutable token { cancelled:false, child:null } to allow cancel.
 */
async function installComfyUI({
    targetDir,
    gitExe,
    basePython,
    settings,
    onLog = () => {},
    onProgress = () => {},
    token = { cancelled: false, child: null },
    runCommand = run
}) {
    const report = (phase, percent, message) => onProgress({ phase, percent: Math.round(percent), message });
    const checkCancel = () => {
        if (token.cancelled) fail('CANCELLED', '安装已取消');
    };

    // ── preflight ────────────────────────────────────────────────────────────
    report('preflight', 1);
    if (!gitExe)
        fail('MISSING_GIT', '需要 Git 才能克隆 ComfyUI。请安装 Git for Windows 或在设置中指定 git.exe。');
    if (!basePython)
        fail('MISSING_PYTHON', '未找到可用的系统 Python。请安装 Python 3 或在向导中手动指定 python.exe。');
    if (!fs.existsSync(basePython)) fail('BAD_PYTHON', `Python 不存在：${basePython}`);
    const plan = preflightTarget(targetDir);
    if (!plan.ok) fail(plan.code, plan.message);
    const root = plan.targetDir;
    const comfySource = path.join(root, 'ComfyUI');
    onLog(`[Install] 目标：${root}`);
    onLog(`[Install] Git：${gitExe}`);
    onLog(`[Install] 基础 Python：${basePython}`);

    // ── clone ComfyUI ────────────────────────────────────────────────────────
    checkCancel();
    report('clone', PHASE.clone);
    fs.mkdirSync(root, { recursive: true });
    const staging = path.join(root, `.vlauncher-comfy-installing`);
    if (fs.existsSync(staging)) await removeDirQuiet(staging);

    const candidates = cloneCandidates(settings);
    const progressNoise =
        /^(remote:\s*)?(Enumerating|Counting|Compressing|Receiving|Resolving|Updating files|Checking out)/;
    const cloneLog = (line) => {
        if (!progressNoise.test(String(line).trim())) onLog(line.slice(0, 400));
        const hits = [...String(line).matchAll(/Receiving objects:\s+(\d+)%/g)];
        if (hits.length) {
            const gitPercent = Math.max(...hits.map((hit) => Number(hit[1])));
            report('clone', PHASE.clone + gitPercent * 0.8);
        }
    };

    let placedSource = false;
    try {
        let cloned = false;
        let lastError = null;
        for (let index = 0; index < candidates.length && !cloned; index += 1) {
            checkCancel();
            const candidate = candidates[index];
            onLog(`[Install] 克隆 (${index + 1}/${candidates.length})：${candidate}`);
            const idleTimeout = /github\.com/i.test(candidate) && candidate === COMFY_REPO ? 60000 : 90000;
            try {
                await runCommand(
                    gitExe,
                    [
                        'clone',
                        '--progress',
                        '--depth',
                        '1',
                        '--no-tags',
                        '--single-branch',
                        candidate,
                        staging
                    ],
                    {
                        cwd: root,
                        timeoutMs: 900000,
                        idleTimeoutMs: idleTimeout,
                        onLog: cloneLog,
                        token
                    }
                );
                cloned = true;
            } catch (error) {
                if (error.code === 'CANCELLED') throw error;
                lastError = error;
                onLog(`[Install] 该源失败：${firstLine(error.message)}`);
                if (fs.existsSync(staging) && !(await removeDirQuiet(staging))) {
                    fail('TARGET_LOCKED', `无法清理未完成的下载：${staging}`);
                }
            }
        }
        if (!cloned) fail('CLONE_FAILED', lastError ? firstLine(lastError.message) : 'ComfyUI 克隆失败');
        checkCancel();
        if (fs.existsSync(comfySource)) fail('COMFY_EXISTS', `${comfySource} 已存在，取消安装以免覆盖`);
        try {
            fs.renameSync(staging, comfySource);
            placedSource = true;
        } catch (error) {
            fail('TARGET_LOCKED', `无法放置 ComfyUI：${firstLine(error.message)}`);
        }
        // Normalise origin so the accelerator URL never lingers in .git/config.
        try {
            await runCommand(gitExe, ['-C', comfySource, 'remote', 'set-url', 'origin', COMFY_REPO], {
                timeoutMs: 30000,
                onLog
            });
        } catch (error) {
            onLog(`[Install] 未能重置 origin：${firstLine(error.message)}`);
        }

        // ── create venv ──────────────────────────────────────────────────────────
        checkCancel();
        report('venv', PHASE.venv, '创建虚拟环境');
        const venvDir = path.join(comfySource, '.venv');
        await runCommand(basePython, ['-m', 'venv', venvDir], {
            cwd: comfySource,
            timeoutMs: 180000,
            onLog,
            token
        });
        const venvPython =
            process.platform === 'win32'
                ? path.join(venvDir, 'Scripts', 'python.exe')
                : path.join(venvDir, 'bin', 'python');
        if (!isFile(fs, venvPython)) fail('VENV_FAILED', `虚拟环境未生成 python：${venvPython}`);

        // ── install dependencies ─────────────────────────────────────────────────
        checkCancel();
        report('deps', PHASE.deps, '安装依赖（可能较大）');
        const indexArgs = pipIndexArgs(settings);
        // Upgrade pip first so the many-wheel install resolves cleanly.
        try {
            await runCommand(venvPython, ['-m', 'pip', 'install', '--upgrade', 'pip', ...indexArgs], {
                cwd: comfySource,
                timeoutMs: 300000,
                onLog,
                token
            });
        } catch (error) {
            if (error.code === 'CANCELLED') throw error;
            onLog(`[Install] pip 升级失败，继续安装 requirements：${firstLine(error.message)}`);
        }
        const requirements = path.join(comfySource, 'requirements.txt');
        if (!isFile(fs, requirements))
            fail('NO_REQUIREMENTS', '克隆的仓库缺少 requirements.txt，可能源不完整');
        await runCommand(
            venvPython,
            [
                '-m',
                'pip',
                'install',
                '--disable-pip-version-check',
                '--no-input',
                '-r',
                requirements,
                ...indexArgs
            ],
            {
                cwd: comfySource,
                timeoutMs: 1800000,
                idleTimeoutMs: 180000,
                onLog: pipLog(report),
                token
            }
        );

        // ── finalize ─────────────────────────────────────────────────────────────
        checkCancel();
        report('finalize', PHASE.finalize);
        for (const sub of ['input', 'output', 'user/default/workflows']) {
            fs.mkdirSync(path.join(comfySource, ...sub.split('/')), { recursive: true });
        }
        report('finalize', 100);
        return { ok: true, comfyDir: root, sourceDir: comfySource, pythonPath: venvPython };
    } catch (error) {
        // A failed/cancelled install must not leave a partial tree behind: it
        // would make the target non-empty and block retrying the wizard.
        try {
            if (placedSource && fs.existsSync(comfySource)) await removeDirQuiet(comfySource);
            else if (fs.existsSync(staging)) await removeDirQuiet(staging);
        } catch (_cleanupError) {
            /* best effort: the original failure is what the user needs */
        }
        throw error;
    }
}

/** Append an index-url to pip when the user enabled a PyPI mirror. */
function pipIndexArgs(settings) {
    if (settings && settings.usePypiMirror) {
        return ['--index-url', settings.pypiMirrorUrl || DEFAULT_PYPI_MIRROR];
    }
    return [];
}

/** Wrap the reporter so pip download lines nudge the bar within the deps band. */
function pipLog(report) {
    return (line) => {
        if (
            /^(Collecting|Downloading|Installing collected packages|Building wheel|Preparing metadata)/.test(
                String(line).trim()
            )
        ) {
            report('deps', Math.min(PHASE.deps + 39, 94), firstLine(line));
        }
    };
}

module.exports = {
    COMFY_REPO,
    detectBasePython,
    preflightTarget,
    installComfyUI,
    cloneCandidates,
    pipIndexArgs
};

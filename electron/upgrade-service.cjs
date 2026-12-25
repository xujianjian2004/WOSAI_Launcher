'use strict';

/**
 * Kernel upgrade safety (Astral-style env_upgrade_in_place / kernel_sync_source):
 *
 *  - In-place kernel upgrade: freeze the python env to a requirements manifest
 *    FIRST, then git fetch + checkout + pip install -r requirements.txt; any
 *    failure restores BOTH the old commit and the frozen package set, and the
 *    receipt says which part rolled back ("失败发生在备份阶段，未修改环境" style).
 *  - Source sync: for installs WITHOUT a .git (zip packages), overwrite only
 *    the source files from the official zip — never touch .git, custom_nodes,
 *    models, input, output, user or __pycache__. No deletes at all.
 *  - Frontend pin: the ComfyUI web UI ships as the comfyui-frontend-package
 *    wheel; listing / pinning / rolling back versions is a pip operation the
 *    env service already knows how to run.
 *
 * Git and pip run through the existing transports (git-command style spawn,
 * envService.pipArgs), so proxy / mirror / encoding behaviour is inherited.
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { gitProcessEnv } = require('./child-run.cjs');

const MAX_STDOUT = 4 * 1024 * 1024;
const MAX_STDERR = 256 * 1024;

const PROTECTED_TOPLEVEL = new Set([
    '.git',
    'custom_nodes',
    'models',
    'input',
    'output',
    'user',
    'temp',
    '.venv',
    '__pycache__'
]);
const SYNC_INCLUDE = /\.(py|json|txt|yaml|yml|toml|cfg|html|css|js|md)$/i;

/** Which rollback applies to a failure phase (pure, tested). */
function rollbackPlan(failedPhase) {
    if (failedPhase === 'backup')
        return { git: false, pip: false, note: '失败发生在备份阶段，未修改环境，无需回滚' };
    if (failedPhase === 'git') return { git: true, pip: false, note: '已回滚内核提交，未触碰依赖' };
    if (failedPhase === 'pip') return { git: true, pip: true, note: '已回滚内核提交并恢复依赖快照' };
    return { git: true, pip: true, note: '已尽力回滚全部变更' };
}

function run(cmd, args, opts = {}) {
    return new Promise((resolve, reject) => {
        const { env, ...rest } = opts;
        const child = spawn(cmd, args, {
            windowsHide: true,
            ...rest,
            // Never let git block on an interactive credential prompt: without this a
            // dead/private origin hangs the whole upgrade (the cancel guard only runs
            // between phases, and the background dock would stay "切换中" forever).
            env: gitProcessEnv({ GIT_TERMINAL_PROMPT: '0', ...env })
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (d) => {
            // pip freeze stdout is parsed line by line; keep the head bounded.
            if (stdout.length < MAX_STDOUT) stdout += String(d).slice(0, MAX_STDOUT - stdout.length);
        });
        child.stderr.on('data', (d) => {
            // Progress noise can be long; only the tail is needed for errors.
            stderr = (stderr + String(d)).slice(-MAX_STDERR);
        });
        child.on('error', reject);
        child.on('close', (code) => {
            // Resolve on 'close', not 'exit': stdout's final data events can arrive
            // AFTER the process exits, so reading `stdout` on 'exit' truncates large
            // outputs (pip freeze) and can empty the `git rev-parse HEAD` snapshot.
            // 'close' fires once both stdio streams have ended, giving complete output.
            // Callers read command *output* (git rev-parse, pip freeze) from stdout;
            // resolving stderr made oldCommit and the pip snapshot silently empty.
            if (code === 0) resolve(stdout);
            else
                reject(
                    Object.assign(
                        new Error(
                            stderr.slice(-400) || stdout.slice(-400) || `${path.basename(cmd)} 退出码 ${code}`
                        ),
                        { exitCode: code }
                    )
                );
        });
    });
}

/**
 * Validate a checkout target before it reaches git argv. Leading dashes, extra
 * words, `..` and control characters are rejected so `ref` can never be parsed
 * by git as an option (like `-f`) or a pathspec separator.
 */
function isValidRef(ref) {
    if (typeof ref !== 'string' || !ref || ref.length > 200 || ref.trim() !== ref) return false;
    if (ref.includes('..') || ref.includes('@{') || ref.endsWith('/')) return false;
    if (ref.endsWith('.') || /\.lock(?:$|\/)/.test(ref)) return false;
    return /^[A-Za-z0-9_][A-Za-z0-9._/-]*$/.test(ref);
}

/**
 * In-place kernel upgrade to a commit/tag. Steps emit through onStep so the
 * background dock can show them; the manifest lives under
 * <launcherDir>/.launcher/upgrade-backups/.
 */
async function upgradeInPlace({
    comfyDir,
    gitExe,
    pythonExe,
    ref,
    launcherDir,
    mirror = '',
    onStep = () => {},
    cancelRef = null,
    runImpl = run
}) {
    const repo = path.join(comfyDir, 'ComfyUI');
    if (!fs.existsSync(path.join(repo, '.git'))) {
        throw Object.assign(new Error('该安装不是 git 仓库，请改用「源码包同步」'), { code: 'NOT_A_REPO' });
    }
    if (!isValidRef(ref)) {
        throw Object.assign(new Error('版本引用不合法'), { code: 'BAD_REF' });
    }
    const runGit = (args) => runImpl(gitExe, ['-C', repo, ...args]);
    const backups = path.join(launcherDir, '.launcher', 'upgrade-backups');
    fs.mkdirSync(backups, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const manifest = path.join(backups, `${stamp}-requirements.txt`);
    const guard = () => {
        if (cancelRef && cancelRef.cancelled) throw Object.assign(new Error('已取消'), { code: 'CANCELLED' });
    };

    let phase = 'backup';
    let oldCommit = '';
    let pipRan = false;
    const steps = [];
    try {
        // 1. snapshot: commit + package set
        onStep({ phase: 'backup', message: '正在备份 Python 环境' });
        oldCommit = (await runGit(['rev-parse', 'HEAD'])).trim();
        const freeze = await runImpl(pythonExe, ['-m', 'pip', 'freeze']);
        fs.writeFileSync(manifest, freeze, 'utf8');
        steps.push({ phase: 'backup', ok: true, manifest, oldCommit });

        // 2. kernel: fetch + checkout
        phase = 'git';
        guard();
        onStep({ phase: 'git', message: `正在切换到 ${ref}` });
        await runGit(['fetch', 'origin', '--tags']);
        guard();
        await runGit(['checkout', String(ref), '--']);
        steps.push({ phase: 'git', ok: true, ref });

        // 3. deps: requirements of the new kernel
        phase = 'pip';
        guard();
        onStep({ phase: 'pip', message: '正在安装 ComfyUI 依赖' });
        const req = path.join(repo, 'requirements.txt');
        if (fs.existsSync(req)) {
            const { pipArgs } = require('./env-service.cjs');
            // pip 在失败退出前可能已经卸载/替换了部分包，必须在发起安装前标记，
            // 否则失败进入 catch 时 pipRan 仍为 false，依赖快照恢复永远不会执行。
            pipRan = true;
            await runImpl(pythonExe, pipArgs('install', ['-r', req], mirror));
        }
        steps.push({ phase: 'pip', ok: true });
        return { ok: true, oldCommit, manifest, steps };
    } catch (error) {
        const plan = rollbackPlan(phase);
        const rollback = { attempted: plan.git || plan.pip, gitOk: false, pipOk: false, note: plan.note };
        // git 与 pip 回滚各自独立执行：一项回滚失败不能连累另一项被跳过。
        const rbErrors = [];
        if (plan.git && oldCommit) {
            try {
                await runGit(['checkout', oldCommit, '--']);
                rollback.gitOk = true;
            } catch (rbError) {
                rbErrors.push(`内核回滚失败：${rbError.message}`);
            }
        }
        if (plan.pip && pipRan && fs.existsSync(manifest)) {
            try {
                const { pipArgs } = require('./env-service.cjs');
                await runImpl(pythonExe, pipArgs('install', ['-r', manifest], mirror));
                rollback.pipOk = true;
            } catch (rbError) {
                rbErrors.push(`依赖恢复失败：${rbError.message}`);
            }
        }
        if (rbErrors.length) {
            rollback.note = `${rbErrors.join('；')}（快照在 ${manifest}，可手动恢复）`;
        }
        return { ok: false, message: error.message, phase, rollback, oldCommit, manifest };
    }
}

/**
 * Source sync for zip installs: extract the official archive and copy ONLY
 * source-shaped files into the repo, skipping protected dirs. Returns counts;
 * nothing is ever deleted (Astral: 不 reset、不清理未跟踪文件).
 */
async function syncSource({ comfyDir, zipPath, extractArchive }) {
    const repo = path.join(comfyDir, 'ComfyUI');
    if (!fs.existsSync(repo)) throw Object.assign(new Error('ComfyUI 目录不存在'), { code: 'NO_REPO' });
    const stage = path.join(comfyDir, '.launcher', `sync-stage-${Date.now()}`);
    const root = await extractArchive(zipPath, stage, null);
    // the archive nests everything under ComfyUI-<ref>/
    let src = root;
    const entries = fs.readdirSync(src, { withFileTypes: true });
    const single = entries.find((e) => e.isDirectory());
    if (entries.length === 1 && single) src = path.join(src, single.name);
    if (!fs.existsSync(path.join(src, 'main.py'))) {
        fs.rmSync(stage, { recursive: true, force: true });
        throw Object.assign(new Error('源码包结构异常：未找到 main.py'), { code: 'BAD_ARCHIVE' });
    }
    let copied = 0;
    let skipped = 0;
    const walk = (dir, rel) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (rel === '' && PROTECTED_TOPLEVEL.has(entry.name)) {
                skipped += 1;
                continue;
            }
            if (entry.name === '__pycache__' || entry.name.startsWith('.')) continue;
            const full = path.join(dir, entry.name);
            const subRel = rel ? `${rel}/${entry.name}` : entry.name;
            if (entry.isDirectory()) walk(full, subRel);
            else if (SYNC_INCLUDE.test(entry.name)) {
                const dest = path.join(repo, subRel);
                fs.mkdirSync(path.dirname(dest), { recursive: true });
                fs.copyFileSync(full, dest);
                copied += 1;
            }
        }
    };
    try {
        walk(src, '');
    } finally {
        try {
            fs.rmSync(stage, { recursive: true, force: true });
        } catch (_e) {}
    }
    return { copied, skipped, repo };
}

// ── frontend pin (comfyui-frontend-package) ──────────────────────────────────

const FRONTEND_PKG = 'comfyui-frontend-package';

/** History of pinned frontend versions, newest first (for one-click rollback). */
function frontendHistoryFile(launcherDir) {
    return path.join(launcherDir, '.launcher', 'frontend-history.json');
}

function readFrontendHistory(launcherDir) {
    try {
        const list = JSON.parse(fs.readFileSync(frontendHistoryFile(launcherDir), 'utf8'));
        return Array.isArray(list) ? list : [];
    } catch (_e) {
        return [];
    }
}

function pushFrontendHistory(launcherDir, version) {
    const list = readFrontendHistory(launcherDir).filter((v) => v !== version);
    list.unshift(version);
    fs.mkdirSync(path.dirname(frontendHistoryFile(launcherDir)), { recursive: true });
    fs.writeFileSync(frontendHistoryFile(launcherDir), JSON.stringify(list.slice(0, 10), null, 2), 'utf8');
    return list.slice(0, 10);
}

/** pipArgs for pinning; the caller runs it through the existing pip task runner. */
function frontendPinArgs(version, mirror) {
    const { pipArgs } = require('./env-service.cjs');
    return pipArgs('install', [`${FRONTEND_PKG}==${version}`], mirror);
}

module.exports = {
    FRONTEND_PKG,
    PROTECTED_TOPLEVEL,
    SYNC_INCLUDE,
    rollbackPlan,
    isValidRef,
    upgradeInPlace,
    syncSource,
    frontendHistoryFile,
    readFrontendHistory,
    pushFrontendHistory,
    frontendPinArgs
};

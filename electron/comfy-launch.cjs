'use strict';

/**
 * Assemble the argv and environment for a ComfyUI launch: structured launch
 * preset, free-form custom args, a probed free port and mirror/encoding env
 * vars. Extracted from the start-comfy handler so the composition rules live
 * in one testable place.
 */
const path = require('path');
const portService = require('./port-service.cjs');
const launchArgs = require('./launch-args.cjs');
const environment = require('./environment.cjs');
const quickDirectories = require('./quick-directories.cjs');
const { applySafeDirEnv } = require('./git-safe-dir.cjs');

async function buildLaunchPlan({ settings, comfyDir, envInfo, runMode, sendLog }) {
    const pythonPath = envInfo.python.executable;
    const gitExePath = envInfo.git.executable;
    const mainPyPath = path.join(comfyDir, 'ComfyUI', 'main.py');

    // Base args: -s main.py --windows-standalone-build
    let args = ['-s', mainPyPath, '--windows-standalone-build'];

    // Add CPU mode flag if needed
    if (runMode === 'cpu') {
        args.push('--cpu');
        sendLog('模式: CPU (添加 --cpu 参数)', 'info');
    }

    // Structured launch preset (settings · 启动参数面板): default entries
    // contribute nothing, and the free-form customArgs is appended AFTER, so a
    // hand-written flag always overrides the panel selection.
    const presetArgs = launchArgs.buildArgs(settings.launchPreset);
    const customArgsText = settings.customArgs && settings.customArgs.trim();
    const customArgTokens = customArgsText ? customArgsText.split(/\s+/) : [];

    // Desktop installs keep input/output/models in a sibling ComfyUI-Shared
    // folder. Use the same shared dirs Comfy Desktop itself launches with, unless
    // the user already passed explicit overrides.
    const sharedArgs = quickDirectories.buildSharedLaunchArgs({
        comfyRoot: comfyDir,
        isDesktopLayout: envInfo.layout === environment.LAYOUT.DESKTOP,
        existingArgs: presetArgs.concat(customArgTokens),
        appDataDir: process.env.APPDATA
    });
    if (sharedArgs.length) {
        args = args.concat(sharedArgs);
        sendLog(`桌面版共享目录: ${sharedArgs.join(' ')}`, 'info');
    }

    if (presetArgs.length) {
        args = args.concat(presetArgs);
        sendLog(`结构化参数: ${presetArgs.join(' ')}`, 'info');
    }

    if (customArgsText) {
        args = args.concat(customArgTokens);
        sendLog(`自定义参数: ${customArgsText}`, 'info');
    }

    // Port governance (Astral-style launch diagnostics): probe before the spawn
    // so a busy 8188 never surfaces as a bare "address already in use" from
    // Python. A taken port steps upward through a small span; a full span names
    // the owners and asks the user to pick one.
    const wantedPort = portService.resolvePort(settings.customArgs);
    const freePort = await portService.findFreePort(wantedPort);
    if (!freePort.port) {
        const firstOwners =
            ((freePort.busy[0] && freePort.busy[0].owners) || [])
                .map((o) => `${o.name}(${o.pid})`)
                .join(', ') || '未知进程';
        throw new Error(
            `端口 ${wantedPort} 及后续 ${portService.PORT_SPAN} 个端口均被占用（首个占用者：${firstOwners}）。` +
                '请在「设置 · 启动参数」里用 --port 手动更换端口。'
        );
    }
    args = portService.applyPort(args, freePort.port);
    if (freePort.port !== wantedPort) {
        sendLog(`端口 ${wantedPort} 被占用，已自动改用 ${freePort.port}`, 'info');
        for (const taken of freePort.busy) {
            const who = (taken.owners || []).map((o) => `${o.name}(${o.pid})`).join(', ') || '未知进程';
            sendLog(`端口 ${taken.port} 被 ${who} 占用`, 'info');
        }
    }

    // Prepare environment variables
    const presetEnv = launchArgs.buildEnv(settings.launchPreset);
    if (Object.keys(presetEnv).length) {
        sendLog(
            `启动环境变量: ${Object.entries(presetEnv)
                .map(([k, v]) => `${k}=${v}`)
                .join(' ')}`,
            'info'
        );
    }
    const env = {
        ...process.env,
        ...presetEnv,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
        // CRITICAL: Tell gitpython where to find git
        GIT_PYTHON_GIT_EXECUTABLE: gitExePath || ''
    };

    // Dubious-ownership pass for every git the ComfyUI tree runs (plugins,
    // Manager UI), scoped to this pack — see git-safe-dir.cjs.
    applySafeDirEnv(env, comfyDir);

    // Prepend the interpreter and git directories so subprocesses can find them.
    // For Desktop installs this is the .venv/Scripts directory (or standalone-env).
    const prepended = [];
    const pythonDir = path.dirname(pythonPath);
    if (pythonDir) prepended.push(pythonDir);
    if (gitExePath) prepended.push(path.dirname(gitExePath));
    if (prepended.length) {
        env.PATH = `${prepended.join(';')};${env.PATH || ''}`;
    }

    // Desktop venvs must not inherit a PYTHONHOME from a portable package.
    delete env.PYTHONHOME;

    // Inject Network Mirrors
    const pypiUrl = settings.pypiMirrorUrl || 'https://pypi.tuna.tsinghua.edu.cn/simple';
    if (settings.usePypiMirror) {
        env['PIP_INDEX_URL'] = pypiUrl;
        sendLog(`[Env] 注入 PIP_INDEX_URL: ${pypiUrl}`, 'info');
    }
    const hfUrl = settings.hfMirrorUrl || 'https://hf-mirror.com';
    if (settings.useHfMirror) {
        env['HF_ENDPOINT'] = hfUrl;
        sendLog(`[Env] 注入 HF_ENDPOINT: ${hfUrl}`, 'info');
    }

    return { args, env, port: freePort.port };
}

module.exports = { buildLaunchPlan };

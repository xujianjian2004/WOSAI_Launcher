'use strict';

// Python environment: packages, versions, mirrors and requirement installs
const path = require('path');
const { spawn, execFile } = require('child_process');
const { dialog } = require('electron');
const envService = require('../env-service.cjs');
const customNodes = require('../custom-nodes-service.cjs');
const pipQueue = require('../pip-queue.cjs');

// The running pip task is shared by install, cancel and progress reporting.
let envTask = null;
// run-update-script (and its requirements.txt fallback) runs pip/git outside
// runPipTask; sharing this flag makes both paths mutually exclusive.
let updateScriptRunning = false;

module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const {
        getMainWindow,
        sendLog,
        mergeWithSavedSettings,
        getComfyDir,
        resolvePythonForSettings,
        isBackupBusy,
        isComfyRunning
    } = ctx;

    ipcMain.handle('env-packages', async (event, settings) => {
        try {
            const { pythonExe, pythonReady, info } = resolvePythonForSettings(settings);
            if (!pythonReady) {
                return { ok: false, code: 'MISSING_PYTHON', source: info.python.source, packages: [] };
            }
            const started = Date.now();
            const result = await envService.collectPackages({ pythonExe });
            console.log(`[Env] pip freeze: ${result.packages.length} packages in ${Date.now() - started} ms`);
            return { ...result, source: info.python.source };
        } catch (error) {
            console.error('[Env] package scan failed:', error);
            return { ok: false, code: 'FAILED', message: error.message, packages: [] };
        }
    });

    function sendEnvTask(event, payload) {
        if (!event || !event.sender || event.sender.isDestroyed()) return;
        event.sender.send('env-task', payload);
    }

    function killTaskTree(child) {
        if (!child || !child.pid) return;
        if (process.platform === 'win32') {
            // pip spawns build subprocesses; kill the whole tree or they keep writing.
            execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
        } else {
            child.kill('SIGKILL');
        }
    }

    async function runPipTask(
        event,
        settings,
        { label, buildArgs, timeoutMs = 1800000, officialFallback = false }
    ) {
        // pipQueue.isBusy() covers extension tasks (install/update/checkout), which
        // run their own pip inside the same site-packages; envTask/updateScriptRunning
        // cover the env page and the core sync.
        if (envTask || updateScriptRunning || isBackupBusy() || pipQueue.isBusy())
            return { ok: false, code: 'BUSY' };
        // Same hazard the extension update path learned about on 2026-12-23: pip
        // replacing a .pyd/.dll that a running ComfyUI has loaded dies halfway
        // (WinError 5) after already uninstalling what it replaced. Package pip
        // mutations funnel through here (and exclude run-update-script via
        // updateScriptRunning); version-switch maintenance is guarded below.
        if (typeof isComfyRunning === 'function' && isComfyRunning()) {
            sendLog(
                '[Env] Task refused: stop ComfyUI before pip install/uninstall (locked files would half-mutate the venv).',
                'error'
            );
            return { ok: false, code: 'COMFY_RUNNING' };
        }
        const { pythonExe, pythonReady } = resolvePythonForSettings(settings);
        if (!pythonReady) return { ok: false, code: 'MISSING_PYTHON' };
        // Snapshot restore rewrites the same venv; pipQueue alone is not enough
        // because restore marks its lock before it acquires the queue.
        try {
            require('../env-snapshot.cjs').assertIdle(getComfyDir(mergeWithSavedSettings(settings)));
        } catch (error) {
            return { ok: false, code: error.code || 'RESTORING', message: error.message };
        }

        const taskId = `env-${Date.now().toString(36)}`;
        const task = { id: taskId, child: null, cancelled: false };
        envTask = task;
        sendEnvTask(event, { taskId, type: 'start', label });

        const runOnce = (indexOverride) =>
            envService.runStreaming(pythonExe, buildArgs(pythonExe, indexOverride), {
                onLine: (line) => sendEnvTask(event, { taskId, type: 'log', line }),
                onSpawn: (child) => {
                    task.child = child;
                    if (task.cancelled) killTaskTree(child);
                },
                timeoutMs
            });

        try {
            let result = await runOnce(undefined);
            // Mirror-lag defense: "no matching distribution" against a mirror is
            // very often a sync delay, not a typo — retry once against the official
            // index (the mirror also back-fetches on such requests). Cancelled or
            // timed-out runs are never retried; neither are lock/build failures.
            const mirror = envMirror(settings);
            if (
                officialFallback &&
                !task.cancelled &&
                !result.timedOut &&
                result.code !== 0 &&
                envService.needsOfficialFallback(result.output, mirror)
            ) {
                sendEnvTask(event, {
                    taskId,
                    type: 'log',
                    line: `[fallback] 镜像源暂无该包/版本，回退官方 PyPI 重试（${envService.OFFICIAL_PYPI_INDEX}）`
                });
                sendLog('[Env] 镜像源缺少目标版本（疑似同步滞后），已回退官方 PyPI 重试', 'info');
                result = await runOnce(envService.OFFICIAL_PYPI_INDEX);
            }
            // The pip exit code is a number the UI cannot translate, so it is reported
            // as one stable code and the detail stays in the streamed task log. A
            // file-lock failure gets its own code: same wording the extensions page
            // uses, not just "see the log".
            const locked = result.code === 0 ? null : customNodes.lockedDependencyError(result.output);
            const code = task.cancelled
                ? 'CANCELLED'
                : result.timedOut
                  ? 'TIMEOUT'
                  : result.code === 0
                    ? 'OK'
                    : locked
                      ? 'DEPENDENCY_LOCKED'
                      : 'PIP_FAILED';
            const ok = code === 'OK';
            sendEnvTask(event, { taskId, type: 'done', ok, code });
            return { ok, code, taskId, output: result.output };
        } finally {
            envTask = null;
        }
    }

    function envMirror(settings) {
        const effective = mergeWithSavedSettings(settings);
        return effective.usePypiMirror ? effective.pypiMirrorUrl || '' : '';
    }

    ipcMain.handle('mirror-test', async (event, urls) => {
        try {
            return { ok: true, latency: await envService.mirrorLatency(urls) };
        } catch (error) {
            return { ok: false, message: error.message, latency: {} };
        }
    });

    ipcMain.handle('env-versions', async (event, settings, name) => {
        try {
            const { pythonExe, pythonReady, effectiveSettings } = resolvePythonForSettings(settings);
            if (!pythonReady) return { ok: false, code: 'MISSING_PYTHON', versions: [] };
            const mirrorUrl = effectiveSettings.usePypiMirror ? effectiveSettings.pypiMirrorUrl : '';
            return await envService.queryVersions({ pythonExe, name, mirrorUrl });
        } catch (error) {
            return { ok: false, code: 'FAILED', message: error.message, versions: [] };
        }
    });

    ipcMain.handle('env-install', (event, settings, payload) => {
        const spec = envService.validateSpec(payload && payload.spec);
        if (!spec) return { ok: false, code: 'INVALID_SPEC' };
        const upgrade = Boolean(payload && payload.upgrade);
        const mirror = envMirror(settings);
        return runPipTask(event, settings, {
            label: `pip install ${upgrade ? '-U ' : ''}${spec}`,
            buildArgs: (python, indexOverride) =>
                envService.pipArgs('install', upgrade ? ['-U', spec] : [spec], indexOverride || mirror),
            officialFallback: true
        });
    });

    ipcMain.handle('env-install-whl', (event, settings, payload) => {
        const fs = require('fs');
        const file = String((payload && payload.path) || '');
        if (!file || !fs.existsSync(file) || !file.toLowerCase().endsWith('.whl')) {
            return { ok: false, code: 'INVALID_PATH' };
        }
        const mirror = envMirror(settings);
        return runPipTask(event, settings, {
            label: `pip install ${path.basename(file)}`,
            buildArgs: (python, indexOverride) =>
                envService.pipArgs('install', [file], indexOverride || mirror),
            officialFallback: true
        });
    });

    ipcMain.handle('env-install-source', (event, settings, payload) => {
        const fs = require('fs');
        const dir = String((payload && payload.dir) || '');
        if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
            return { ok: false, code: 'INVALID_PATH' };
        }
        const requirements = path.join(dir, 'requirements.txt');
        const hasRequirements = fs.existsSync(requirements);
        const mirror = envMirror(settings);
        return runPipTask(event, settings, {
            label: `pip install ${path.basename(dir)}${hasRequirements ? ' (requirements.txt)' : ''}`,
            buildArgs: (python, indexOverride) =>
                envService.pipArgs(
                    'install',
                    hasRequirements ? ['-r', requirements] : [dir],
                    indexOverride || mirror
                ),
            officialFallback: true
        });
    });

    ipcMain.handle('env-uninstall', (event, settings, payload) => {
        const name = envService.validateName(payload && payload.name);
        if (!name) return { ok: false, code: 'INVALID_NAME' };
        return runPipTask(event, settings, {
            label: `pip uninstall -y ${name}`,
            buildArgs: (_python) => envService.pipArgs('uninstall', ['-y', name]),
            timeoutMs: 300000
        });
    });

    ipcMain.handle('env-check', async (event, settings) => {
        if (envTask) return { ok: false, code: 'BUSY' };
        const { pythonExe, pythonReady } = resolvePythonForSettings(settings);
        if (!pythonReady) return { ok: false, code: 'MISSING_PYTHON' };
        const taskId = `env-${Date.now().toString(36)}`;
        // pip check is a short in-page check: keep its task log, but let the
        // notice toast be the only floating result (no background dock card).
        sendEnvTask(event, { taskId, type: 'start', label: 'pip check', dock: false });
        // Nothing to release afterwards: pip check is short and not cancellable by design.
        const result = await envService.runStreaming(pythonExe, envService.pipArgs('check'), {
            onLine: (line) => sendEnvTask(event, { taskId, type: 'log', line, dock: false }),
            timeoutMs: 300000
        });
        const conflicts = envService.parseCheck(result.output);
        sendEnvTask(event, {
            taskId,
            type: 'done',
            ok: result.code === 0,
            code: result.code === 0 ? 'OK' : 'CONFLICTS',
            conflicts: conflicts.length,
            dock: false
        });
        return { ok: result.code === 0, taskId, conflicts };
    });

    ipcMain.handle('env-export', async (event, settings) => {
        const { pythonExe, pythonReady } = resolvePythonForSettings(settings);
        if (!pythonReady) return { ok: false, code: 'MISSING_PYTHON' };

        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const target = await dialog.showSaveDialog(getMainWindow(), {
            title: '导出库列表',
            defaultPath: `requirements-${stamp}.txt`,
            filters: [{ name: 'Text', extensions: ['txt'] }]
        });
        if (target.canceled || !target.filePath) return { ok: false, code: 'CANCELED' };

        const result = await envService.runStreaming(pythonExe, envService.pipArgs('freeze'), {
            timeoutMs: 300000
        });
        if (result.code !== 0)
            return { ok: false, code: 'FREEZE_FAILED', message: result.output.slice(-400) };
        const fs = require('fs');
        fs.writeFileSync(target.filePath, `${envService.exportRequirements(result.output)}\n`, 'utf8');
        sendLog(`[Env] requirements exported: ${target.filePath}`, 'system');
        return { ok: true, path: target.filePath };
    });

    ipcMain.handle('env-import', async (event, settings) => {
        const picked = await dialog.showOpenDialog(getMainWindow(), {
            title: '还原库列表',
            properties: ['openFile'],
            filters: [{ name: 'Requirements', extensions: ['txt'] }]
        });
        if (picked.canceled || !picked.filePaths.length) return { ok: false, code: 'CANCELED' };
        const file = picked.filePaths[0];
        const mirror = envMirror(settings);
        return runPipTask(event, settings, {
            label: `pip install -r ${path.basename(file)}`,
            buildArgs: (python, indexOverride) =>
                envService.pipArgs('install', ['-r', file], indexOverride || mirror),
            officialFallback: true
        });
    });

    ipcMain.handle('env-task-cancel', () => {
        if (!envTask) return { ok: false, code: 'NO_TASK' };
        envTask.cancelled = true;
        killTaskTree(envTask.child);
        return { ok: true };
    });

    ipcMain.handle('env-deps-report', async (event, settings) => {
        try {
            const { pythonExe, pythonReady, comfyDir } = resolvePythonForSettings(settings);
            if (!pythonReady) return { ok: false, code: 'MISSING_PYTHON', nodes: [] };
            const packages = await envService.collectPackages({ pythonExe });
            if (!packages.ok) return { ok: false, code: packages.code || 'FREEZE_FAILED', nodes: [] };
            const report = await customNodes.checkRequirements({
                comfyRoot: comfyDir,
                installedNames: packages.packages.map((pkg) => pkg.name)
            });
            return { ...report, installed: packages.packages.length };
        } catch (error) {
            console.error('[Env] dependency report failed:', error);
            return { ok: false, code: 'FAILED', message: error.message, nodes: [] };
        }
    });

    ipcMain.handle('env-install-specs', (event, settings, payload) => {
        const specs = (Array.isArray(payload && payload.specs) ? payload.specs : [])
            .map((spec) => envService.validateSpec(spec))
            .filter(Boolean);
        if (!specs.length) return { ok: false, code: 'INVALID_SPEC' };
        const mirror = envMirror(settings);
        return runPipTask(event, settings, {
            label: `pip install ${specs.length} package(s)`,
            buildArgs: (python, indexOverride) =>
                envService.pipArgs('install', specs, indexOverride || mirror),
            officialFallback: true
        });
    });

    // Caller holds updateScriptRunning and has already enforced busy/running guards.
    function installRequirements(comfyDir, pythonExe) {
        const fs = require('fs');
        const comfySource = path.join(comfyDir, 'ComfyUI');
        const requirements = path.join(comfySource, 'requirements.txt');
        if (!fs.existsSync(requirements)) {
            return Promise.resolve({
                success: false,
                code: 'NO_REQUIREMENTS',
                message: 'requirements.txt 不存在，跳过依赖更新'
            });
        }
        if (!pythonExe || !fs.existsSync(pythonExe)) {
            return Promise.resolve({
                success: false,
                code: 'MISSING_PYTHON',
                message: '未找到 Python 解释器，跳过依赖更新'
            });
        }
        sendLog('正在同步新版本的依赖 (pip install -r requirements.txt)...', 'system');
        const child = spawn(pythonExe, ['-m', 'pip', 'install', '-r', requirements], {
            cwd: comfySource,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
        });
        child.stdout.on('data', (data) => {
            const text = data.toString().trim();
            if (text) sendLog(text, 'info');
        });
        child.stderr.on('data', (data) => {
            const text = data.toString().trim();
            if (text) sendLog(text, 'error');
        });
        return new Promise((resolve) => {
            child.on('close', (code) => {
                if (code === 0) {
                    sendLog('依赖同步完成', 'system');
                    resolve({ success: true, message: '依赖同步完成' });
                } else {
                    sendLog(`依赖同步失败，退出码: ${code}`, 'error');
                    resolve({ success: false, message: `依赖同步失败，退出码: ${code}` });
                }
            });
            child.on('error', (err) => {
                sendLog(`依赖同步出错: ${err.message}`, 'error');
                resolve({ success: false, message: err.message });
            });
        });
    }

    ipcMain.handle('run-update-script', async () => {
        const fs = require('fs');
        if (envTask || updateScriptRunning || (typeof isBackupBusy === 'function' && isBackupBusy())) {
            return { success: false, code: 'BUSY', message: '已有依赖安装或更新任务正在进行中' };
        }
        if (typeof isComfyRunning === 'function' && isComfyRunning()) {
            sendLog('[Update Script] 已拒绝：ComfyUI 正在运行，请先停止再执行依赖更新。', 'error');
            return {
                success: false,
                code: 'COMFY_RUNNING',
                message: 'ComfyUI 正在运行，请先停止后再执行依赖更新'
            };
        }
        const effective = mergeWithSavedSettings({});
        const comfyDir = getComfyDir(effective);
        const { pythonExe } = resolvePythonForSettings(effective);
        const updateBatPath = path.join(comfyDir, 'update', 'update_comfyui.bat');
        try {
            require('../env-snapshot.cjs').assertIdle(comfyDir);
        } catch (error) {
            return {
                success: false,
                code: error.code || 'RESTORING',
                message: error.message
            };
        }

        // Claim the core-sync slot before queueing, so a second switch (or an
        // env-page pip task) is refused while we wait, not only while we run.
        updateScriptRunning = true;
        let releasePip = null;
        try {
            // The version switch fires this in the background while the user may
            // already have a bulk extension update running. Both write the same
            // site-packages (measured 2026-12-25: requirements sync vs extension
            // pip → cv2.pyd WinError 5, `~omfy_kitchen` leftovers), so queue for
            // the shared turn instead of running concurrently.
            if (pipQueue.isBusy()) {
                sendLog('[Update Script] 插件任务正在写入依赖环境，依赖同步排队等待其完成…', 'system');
            }
            releasePip = await pipQueue.acquire('core-sync');
            if (!fs.existsSync(updateBatPath)) {
                // Only the portable package ships update/update_comfyui.bat. Desktop and
                // 秋枼 / 绘世 installs manage ComfyUI as a git checkout, so the equivalent
                // action after a version switch is installing that version's requirements.
                return await installRequirements(comfyDir, pythonExe);
            }

            return await new Promise((resolve) => {
                // Execute the bat file and wait for completion
                const updateProcess = spawn('cmd.exe', ['/c', updateBatPath], {
                    cwd: path.join(comfyDir, 'update'),
                    stdio: ['ignore', 'pipe', 'pipe'],
                    windowsHide: true
                });

                // Bound accumulated output; full lines are already streamed via sendLog.
                let output = '';
                let errorOutput = '';

                updateProcess.stdout.on('data', (data) => {
                    const text = data.toString();
                    output = (output + text).slice(-65536);
                    const trimmed = text.trim();
                    if (trimmed) sendLog(trimmed, 'info');
                });

                updateProcess.stderr.on('data', (data) => {
                    const text = data.toString();
                    errorOutput = (errorOutput + text).slice(-65536);
                    const trimmed = text.trim();
                    if (trimmed) sendLog(trimmed, 'error');
                });

                updateProcess.on('close', (code) => {
                    if (code === 0) {
                        sendLog('更新脚本执行完成', 'system');
                        resolve({ success: true, message: '更新脚本执行成功', output });
                    } else {
                        sendLog(`更新脚本执行失败，退出码: ${code}`, 'error');
                        resolve({
                            success: false,
                            message: `更新脚本执行失败，退出码: ${code}`,
                            error: errorOutput
                        });
                    }
                });

                updateProcess.on('error', (err) => {
                    sendLog(`更新脚本执行出错: ${err.message}`, 'error');
                    resolve({ success: false, message: err.message });
                });
            });
        } finally {
            if (releasePip) releasePip();
            updateScriptRunning = false;
        }
    });
};

// Read by the backup/snapshot modules: pip, core sync and backup write to the
// same environment.
module.exports.isRunning = () => Boolean(envTask || updateScriptRunning);

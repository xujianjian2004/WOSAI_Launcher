'use strict';

// ComfyUI from-scratch installation (the "install ComfyUI" gap).
const fs = require('fs');
const environment = require('../environment.cjs');
const installer = require('../comfy-installer.cjs');

// Only one install runs at a time; its mutable token lets the UI cancel it.
let activeToken = null;

module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const {
        sendLog,
        getSettings,
        getComfyDir,
        mergeWithSavedSettings,
        configPath,
        getMainWindow,
        invalidateSettingsCache
    } = ctx;

    // Guard so a channel is only ever sent through a literal `.webContents.send`
    // call at each site (kept visible to the static wiring test).
    const targetWin = () => {
        const win = getMainWindow();
        return win && !win.isDestroyed() ? win : null;
    };

    // Is the current comfyDir already a usable install? Drives the wizard CTA.
    ipcMain.handle('install-check-state', async (event, settings) => {
        try {
            const effective = mergeWithSavedSettings(settings || {});
            const comfyDir = getComfyDir(effective);
            const installed =
                environment.looksLikeComfyRoot(comfyDir, fs) ||
                fs.existsSync(require('path').join(comfyDir, 'ComfyUI', 'main.py'));
            return {
                ok: true,
                installed,
                comfyDir,
                layout: environment.detectLayout(comfyDir, fs)
            };
        } catch (error) {
            return { ok: false, code: error.code || 'FAILED', message: error.message, installed: false };
        }
    });

    // Auto-detect a base interpreter the venv can be built from.
    ipcMain.handle('install-detect-python', async (event, customPath) => {
        try {
            const found = await installer.detectBasePython(customPath);
            if (!found) return { ok: false, code: 'NO_PYTHON', message: '未检测到系统 Python 3' };
            return { ok: true, executable: found.executable, source: found.source };
        } catch (error) {
            return { ok: false, code: error.code || 'FAILED', message: error.message };
        }
    });

    ipcMain.handle('install-preflight', async (event, targetDir) => {
        try {
            return installer.preflightTarget(String(targetDir || '').trim() || process.cwd());
        } catch (error) {
            return { ok: false, code: error.code || 'FAILED', message: error.message };
        }
    });

    // Persist the freshly installed environment into launcher-settings.json so the
    // next "start" resolves it. collapseActive is mandatory here: with the
    // multi-environment model the ACTIVE ENTRY owns the paths, and writing only the
    // top level would be overwritten by the stale env values on the next read.
    function persistInstallResult(comfyDir, pythonPath) {
        try {
            if (!configPath) return false;
            const merged = { ...getSettings(), comfyDir, pythonPath };
            const stored = require('../environments.cjs').collapseActive(merged);
            // Stage to a temp file then rename so a crash mid-write cannot leave a
            // truncated launcher-settings.json behind.
            const tmp = `${configPath}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify(stored, null, 2), 'utf-8');
            fs.renameSync(tmp, configPath);
            if (typeof invalidateSettingsCache === 'function') invalidateSettingsCache();
            return true;
        } catch (error) {
            console.error('[Install] failed to persist settings:', error);
            return false;
        }
    }

    ipcMain.handle('install-run', (event, settings, payload) => {
        if (activeToken) return { ok: false, code: 'BUSY', message: '已有安装任务在进行中' };
        const targetDir = String((payload && payload.targetDir) || '').trim();
        const basePython = String((payload && payload.basePython) || '').trim();
        if (!targetDir) return { ok: false, code: 'NO_TARGET', message: '请先选择安装目录' };

        const effective = mergeWithSavedSettings(settings || {});
        const gitExe = environment.resolveGit(targetDir, effective, fs, process.env).executable;

        const token = { cancelled: false, child: null };
        activeToken = token;
        sendLog('[Install] 开始安装 ComfyUI', 'system');

        // Fire-and-forget; the renderer watches install-progress / install-log and
        // the resolve value only reports the final structured outcome.
        installer
            .installComfyUI({
                targetDir,
                gitExe,
                basePython: basePython || null,
                settings: effective,
                onLog: (line) => {
                    const w = targetWin();
                    if (w) w.webContents.send('install-log', String(line).slice(0, 800));
                    sendLog(`[Install] ${line}`, 'info');
                },
                onProgress: (progress) => {
                    const w = targetWin();
                    if (w) w.webContents.send('install-progress', progress);
                },
                token
            })
            .then((result) => {
                const persisted = persistInstallResult(result.comfyDir, result.pythonPath);
                const donePayload = persisted
                    ? { ok: true, ...result, persisted }
                    : {
                          ok: true,
                          ...result,
                          persisted,
                          message:
                              'ComfyUI 文件已安装完成，但环境配置写入设置文件失败，请在设置页检查保存权限后手动添加环境。'
                      };
                if (persisted) {
                    sendLog(`[Install] ComfyUI 安装完成：${result.comfyDir}`, 'system');
                } else {
                    sendLog(`[Install] ${donePayload.message}`, 'error');
                }
                const w = targetWin();
                if (w) w.webContents.send('install-done', donePayload);
                return donePayload;
            })
            .catch((error) => {
                const aborted = error.code === 'CANCELLED';
                sendLog(
                    `[Install] ${aborted ? '已取消' : '失败'}：${error.message}`,
                    aborted ? 'system' : 'error'
                );
                const w = targetWin();
                if (w)
                    w.webContents.send('install-done', {
                        ok: false,
                        code: error.code || 'FAILED',
                        message: error.message,
                        cancelled: aborted
                    });
                return {
                    ok: false,
                    code: error.code || 'FAILED',
                    message: error.message,
                    cancelled: aborted
                };
            })
            .finally(() => {
                activeToken = null;
            });

        return { ok: true, started: true };
    });

    ipcMain.handle('install-cancel', async () => {
        if (!activeToken) return { ok: false, code: 'NOT_RUNNING' };
        activeToken.cancelled = true;
        if (activeToken.child) {
            try {
                activeToken.child.kill();
            } catch (_error) {
                /* gone */
            }
        }
        return { ok: true };
    });
};

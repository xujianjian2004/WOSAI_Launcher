'use strict';

// One-click bug report bundling, surfaced from the Console's export flow. It
// shares the same "choose where to save" UX as the plain .txt export, but writes
// a .zip of diagnostics + the live console buffer.
const path = require('path');
const fs = require('fs');
const { dialog, app } = require('electron');
const environment = require('../environment.cjs');
const logPackage = require('../log-package-service.cjs');

module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const {
        getSettings,
        getLauncherDir,
        getComfyDir,
        describeEnvironment,
        configPath,
        sendLog,
        getMainWindow
    } = ctx;

    ipcMain.handle('log-package-create', async (event, payload) => {
        try {
            const consoleLog = typeof payload?.consoleLog === 'string' ? payload.consoleLog : '';
            if (!consoleLog.trim()) {
                return {
                    ok: false,
                    canceled: false,
                    code: 'EMPTY',
                    message: '控制台暂无可导出的日志',
                    zipPath: ''
                };
            }

            // Choose the destination first, so a cancel costs nothing and never leaves
            // a half-built report behind — mirroring the plain-text export dialog.
            const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            const result = await dialog.showSaveDialog(getMainWindow(), {
                title: '生成诊断包',
                defaultPath: path.join(app.getPath('desktop'), `wosai-report-${stamp}.zip`),
                filters: [{ name: '诊断包 (zip)', extensions: ['zip'] }]
            });
            if (result.canceled || !result.filePath) {
                return { ok: false, canceled: true, zipPath: '' };
            }

            const settings = getSettings();
            const comfyDir = getComfyDir(settings);
            const envInfo = describeEnvironment(comfyDir, settings);
            const renderState = (() => {
                try {
                    return JSON.parse(
                        fs.readFileSync(path.join(getLauncherDir(), '.launcher', 'render_state.json'), 'utf8')
                    );
                } catch (_e) {
                    return null;
                }
            })();
            // Include the stall-probe snapshot + log tail.
            let stallProbe = null;
            try {
                stallProbe = require('../stall-probe.cjs').snapshot();
            } catch (error) {
                console.warn('[Report] stall-probe snapshot failed:', error.message);
            }

            const zipPath = /\.zip$/i.test(result.filePath) ? result.filePath : `${result.filePath}.zip`;
            sendLog('[Report] 正在收集诊断信息…', 'system');
            const built = await logPackage.buildLogPackage({
                launcherDir: getLauncherDir(),
                settingsPath: configPath,
                settings,
                envInfo,
                renderState,
                stallProbe,
                stallLogPath: path.join(getLauncherDir(), '.launcher', 'stall_probe.log'),
                consoleLog,
                comfySourceDir: path.join(comfyDir, 'ComfyUI'),
                gitExe: envInfo.git
                    ? envInfo.git.executable
                    : environment.resolveGit(comfyDir, settings, fs, process.env).executable,
                zipPath
            });
            if (built.ok) sendLog(`[Report] 诊断包已生成：${built.zipPath}`, 'system');
            else sendLog(`[Report] ${built.message}`, 'error');
            return { ...built, canceled: false };
        } catch (error) {
            return {
                ok: false,
                canceled: false,
                code: error.code || 'FAILED',
                message: error.message,
                zipPath: ''
            };
        }
    });
};

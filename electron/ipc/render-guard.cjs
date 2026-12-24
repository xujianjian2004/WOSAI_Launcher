'use strict';

// Render guard: expose the auto/compat/safe state to the UI and allow overrides.
module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const { getLauncherDir, sendLog } = ctx;
    const renderGuard = require('../render-guard.cjs');

    ipcMain.handle('render-guard-get', () => {
        const state = renderGuard.readState(getLauncherDir());
        return { ok: true, current: renderGuard.current(), state };
    });

    // Persist a manual mode choice. GPU flags only take effect on a fresh process,
    // so we report requiresRestart and let the UI offer the relaunch.
    ipcMain.handle('render-guard-set', (event, mode) => {
        const result = renderGuard.setMode(getLauncherDir(), mode);
        sendLog(`[RenderGuard] 手动设置渲染模式：${result.mode}（重启后生效）`, 'system');
        return { ok: true, ...result };
    });

    ipcMain.handle('render-guard-relaunch', () => {
        const { app } = require('electron');
        app.relaunch();
        app.exit(0);
        return { ok: true };
    });
};

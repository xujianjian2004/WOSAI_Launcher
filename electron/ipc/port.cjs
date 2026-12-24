'use strict';

// Port diagnostics surfaced on the Console page: who owns the ComfyUI port and
// an explicit kill, both driven by port-service.cjs. The kill handler never
// picks a target itself — the UI confirms each PID first.
const portService = require('../port-service.cjs');

module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const { mergeWithSavedSettings, getRuntimePort } = ctx;

    ipcMain.handle('port-status', async (event, settings) => {
        try {
            const effective = mergeWithSavedSettings(settings || {});
            // Prefer the port the running session actually grabbed (launch stepping).
            const live = typeof getRuntimePort === 'function' ? getRuntimePort() : 0;
            const port = live || portService.resolvePort(effective.customArgs);
            const inUse = await portService.portInUse(port);
            const owners = inUse ? await portService.listOwners(port) : [];
            return { ok: true, port, runtime: Boolean(live), inUse, owners };
        } catch (error) {
            return { ok: false, message: error.message };
        }
    });

    ipcMain.handle('port-kill', async (event, pid) => {
        return portService.killOwner(pid);
    });
};

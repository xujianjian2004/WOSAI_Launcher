'use strict';

// Remote announcements feed.
const announcement = require('../announcement-service.cjs');

module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const { getLauncherDir } = ctx;

    ipcMain.handle('announcement-get', async (event, payload) => {
        try {
            const force = Boolean(payload && payload.force);
            const res = await announcement.getAnnouncements(getLauncherDir(), { force });
            return res;
        } catch (error) {
            return { ok: false, code: error.code || 'FAILED', message: error.message, items: [] };
        }
    });
};

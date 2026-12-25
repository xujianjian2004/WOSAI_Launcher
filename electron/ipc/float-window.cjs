'use strict';

// Desktop always-on-top float window IPC surface.
module.exports = function registerFloatWindowIpc(ctx) {
    const { ipcMain } = require('electron');
    const { floatWindow } = ctx;

    ipcMain.handle('float-window-get', () => floatWindow.getState());
    ipcMain.handle('float-window-set', (_event, enabled) => floatWindow.setEnabled(Boolean(enabled)));
    ipcMain.handle('float-window-sync', (_event, payload) => {
        floatWindow.sync(payload);
        return true;
    });
    ipcMain.handle('float-window-resize', (_event, height) => {
        floatWindow.resize(height);
        return true;
    });
    ipcMain.handle('float-window-focus-main', () => {
        floatWindow.focusMain();
        return true;
    });
    ipcMain.handle('float-window-close', () => {
        floatWindow.setEnabled(false);
        return true;
    });
};

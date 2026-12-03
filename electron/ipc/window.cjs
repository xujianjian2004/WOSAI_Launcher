'use strict';

// Window chrome, native dialogs and shell integration, split out of main.cjs.
const path = require('path');
const { ipcMain, dialog, app, shell, clipboard } = require('electron');

module.exports = function registerWindowIpc(ctx) {
    const { getMainWindow, rememberWindowBackground } = ctx;

    // Window control handlers
    ipcMain.handle('minimize-window', () => {
      if (getMainWindow()) getMainWindow().minimize();
    });

    ipcMain.handle('maximize-window', () => {
      if (getMainWindow()) {
        if (getMainWindow().isMaximized()) {
          getMainWindow().unmaximize();
        } else {
          getMainWindow().maximize();
        }
      }
    });

    ipcMain.handle('close-window', () => {
      if (getMainWindow()) getMainWindow().close();
    });

    // Select directory dialog
    ipcMain.handle('select-directory', async () => {
      const { dialog } = require('electron');
      const result = await dialog.showOpenDialog(getMainWindow(), {
        properties: ['openDirectory']
      });
      if (!result.canceled && result.filePaths.length > 0) {
        return result.filePaths[0];
      }
      return null;
    });

    // Select file dialog
    ipcMain.handle('select-file', async (event, filters) => {
      const { dialog } = require('electron');
      const options = {
        properties: ['openFile']
      };
      if (filters && filters.length > 0) {
        options.filters = filters;
      }
      const result = await dialog.showOpenDialog(getMainWindow(), options);
      if (!result.canceled && result.filePaths.length > 0) {
        return result.filePaths[0];
      }
      return null;
    });

    // Export the console log to a user-chosen file
    ipcMain.handle('export-logs', async (event, payload) => {
      const fs = require('fs');
      const path = require('path');
      const { dialog } = require('electron');
      const content = typeof payload?.content === 'string' ? payload.content : '';
      if (!content.trim()) {
        return { success: false, canceled: false, error: '没有可导出的日志内容' };
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const suggested = payload?.fileName && /^[\w.\- ]+$/.test(payload.fileName)
        ? payload.fileName
        : `vlauncher-log-${stamp}.txt`;
      const result = await dialog.showSaveDialog(getMainWindow(), {
        title: '导出日志',
        defaultPath: path.join(app.getPath('documents'), suggested),
        filters: [
          { name: '文本日志', extensions: ['txt'] },
          { name: '所有文件', extensions: ['*'] }
        ]
      });
      if (result.canceled || !result.filePath) {
        return { success: false, canceled: true };
      }
      try {
        fs.writeFileSync(result.filePath, content, 'utf8');
        return { success: true, canceled: false, filePath: result.filePath };
      } catch (error) {
        return { success: false, canceled: false, error: error.message };
      }
    });

    ipcMain.handle('open-url', async (event, url) => {
      const { shell } = require('electron');
      // Check if URL is valid to prevent security issues? 
      // For now trust the app is only opening safe links from UI.
      if (url && (url.startsWith('http') || url.startsWith('https'))) {
        await shell.openExternal(url);
      }
    });

    // The dashboard's copy action: Electron's clipboard works from a file://
    // window, where navigator.clipboard is unavailable.
    ipcMain.handle('copy-text', (_event, text) => {
      if (typeof text !== 'string' || !text.trim()) return false;
      clipboard.writeText(text);
      return true;
    });

    ipcMain.handle('appearance-background', (_event, background) => {
      if (typeof background !== 'string' || !/^#[0-9a-f]{6}$/i.test(background)) return false;
      // Recorded for the next launch only. The page covers the whole client area,
      // so repainting the frame mid-session changes nothing on screen but forces a
      // full native repaint - which reads as a hitch exactly when the palette flips
      // between light and dark.
      rememberWindowBackground(background);
      return true;
    });
};

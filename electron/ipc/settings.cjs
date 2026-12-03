'use strict';

// Settings, environment summary and hardware stats
const fs = require('fs');
const environment = require('../environment.cjs');
const hardwareStats = require('../hardware-stats.cjs');

module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const { getSettings, mergeWithSavedSettings, getComfyDir, describeEnvironment, isComfyRunning } = ctx;

    ipcMain.handle('load-settings', async () => {
      return getSettings();
    });

    ipcMain.handle('save-settings', async (event, settings) => {
      const fs = require('fs');
      try {
        fs.writeFileSync(configPath, JSON.stringify(settings, null, 2), 'utf-8');
        return true;
      } catch (e) {
        console.error('Failed to save settings:', e);
        return false;
      }
    });

    ipcMain.handle('get-environment-info', async (event, settings) => {
      const effectiveSettings = mergeWithSavedSettings(settings);
      const comfyDir = getComfyDir(effectiveSettings);
      const info = describeEnvironment(comfyDir, effectiveSettings);
      return {
        comfyDir: info.comfyDir,
        layout: info.layout,
        python: info.python.executable,
        pythonSource: info.python.source,
        git: info.git.executable,
        gitSource: info.git.source,
        venv: info.python.venv
      };
    });

    function resolveComfyPort(settings) {
      const args = String((settings && settings.customArgs) || '');
      const match = args.match(/--port(?:[=\s]+)(\d{2,5})/);
      return match ? Number(match[1]) : 8188;
    }

    ipcMain.handle('hardware-stats', async (event, settings) => {
      try {
        const effectiveSettings = mergeWithSavedSettings(settings);
        return await hardwareStats.collect({
          comfyDir: getComfyDir(effectiveSettings),
          port: resolveComfyPort(effectiveSettings),
          comfyRunning: Boolean(isComfyRunning())
        });
      } catch (error) {
        console.error('[Hardware] collect failed:', error);
        return { ok: false, message: error.message };
      }
    });
};

'use strict';

// WOSAI-ComfyUI installation and custom node management
const fs = require('fs');
const { shell } = require('electron');
const environment = require('../environment.cjs');
const customNodes = require('../custom-nodes-service.cjs');

// Extension state outlives a single IPC call, so it lives at module scope.
let extensionBusy = false;
let extensionInstallProgress = null;

module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const { sendLog, getSettings, getComfyDir, psBridgeService } = ctx;

    ipcMain.handle('get-ps-bridge-status', () => psBridgeService.getStatus());

    ipcMain.handle('update-ps-bridge', () => psBridgeService.update());

    ipcMain.handle('open-ps-bridge-directory', async () => {
      try {
        const message = await require('electron').shell.openPath(await psBridgeService.directoryToOpen());
        return { success: !message, message };
      } catch (error) {
        return { success: false, message: error.message };
      }
    });

    function customNodeContext(settings) {
      const fs = require('fs');
      const effective = { ...getSettings(), ...(settings || {}) };
      const comfyRoot = getComfyDir(effective);
      return {
        comfyRoot,
        settings: effective,
        gitExe: environment.resolveGit(comfyRoot, effective, fs, process.env).executable,
        pythonExe: environment.resolvePython(comfyRoot, effective, fs).executable
      };
    }

    async function runExtensionTask(task) {
      if (extensionBusy) {
        return { ok: false, code: 'BUSY', message: 'Another extension task is still running' };
      }
      extensionBusy = true;
      try {
        return await task();
      } catch (error) {
        console.error('[Extensions]', error);
        sendLog(`[Extensions] ${error.message}`, 'error');
        return { ok: false, code: error.code || 'FAILED', message: error.message };
      } finally {
        extensionBusy = false;
      }
    }

    ipcMain.handle('custom-nodes-list', async (event, settings) => {
      try {
        const ctx = customNodeContext(settings);
        return await customNodes.list({ comfyRoot: ctx.comfyRoot, gitExe: ctx.gitExe });
      } catch (error) {
        console.error('[Extensions] list failed:', error);
        return { ok: false, code: error.code || 'FAILED', message: error.message, items: [] };
      }
    });

    ipcMain.handle('custom-node-set-enabled', async (event, settings, dirName, enabled) => {
      try {
        const ctx = customNodeContext(settings);
        const result = customNodes.setEnabled({ comfyRoot: ctx.comfyRoot, dirName, enabled });
        sendLog(`[Extensions] ${enabled ? 'Enabled' : 'Disabled'}: ${dirName}`, 'system');
        return result;
      } catch (error) {
        sendLog(`[Extensions] ${error.message}`, 'error');
        return { ok: false, code: error.code || 'FAILED', message: error.message };
      }
    });

    ipcMain.handle('custom-node-uninstall', async (event, settings, dirName) => {
      try {
        const ctx = customNodeContext(settings);
        const result = customNodes.uninstall({ comfyRoot: ctx.comfyRoot, dirName });
        sendLog(`[Extensions] Moved to trash: ${dirName} -> ${result.trashPath}`, 'system');
        return result;
      } catch (error) {
        sendLog(`[Extensions] ${error.message}`, 'error');
        return { ok: false, code: error.code || 'FAILED', message: error.message };
      }
    });

    ipcMain.handle('custom-node-install-status', () => ({
      ok: true,
      busy: extensionBusy,
      progress: extensionInstallProgress
    }));

    ipcMain.handle('custom-node-install', (event, settings, url) => runExtensionTask(async () => {
      const ctx = customNodeContext(settings);
      sendLog(`[Extensions] Installing ${url}`, 'system');
      let result;
      try {
        result = await customNodes.install({
          comfyRoot: ctx.comfyRoot,
          gitExe: ctx.gitExe,
          pythonExe: ctx.pythonExe,
          settings: ctx.settings,
          url,
          onLog: line => sendLog(`[Extensions] ${line}`, 'info'),
          onProgress: progress => {
            extensionInstallProgress = { url, ...progress };
            if (!event.sender.isDestroyed()) event.sender.send('extension-install-progress', { url, ...progress });
          }
        });
      } finally {
        extensionInstallProgress = null;
      }
      sendLog(`[Extensions] Installed ${result.name}${result.dependenciesInstalled ? ' (dependencies installed)' : ''}`, 'system');
      return result;
    }));

    ipcMain.handle('custom-node-update', (event, settings, dirName) => runExtensionTask(async () => {
      const ctx = customNodeContext(settings);
      sendLog(`[Extensions] Updating ${dirName}`, 'system');
      const result = await customNodes.update({
        comfyRoot: ctx.comfyRoot,
        gitExe: ctx.gitExe,
        pythonExe: ctx.pythonExe,
        settings: ctx.settings,
        dirName,
        onLog: line => sendLog(`[Extensions] ${line}`, 'info')
      });
      sendLog(`[Extensions] ${dirName} ${result.changed ? `updated to ${result.hash}` : 'is already up to date'}`, 'system');
      return result;
    }));

    ipcMain.handle('custom-node-updates', async (event, settings, items) => {
      try {
        const ctx = customNodeContext(settings);
        return await customNodes.checkUpdates({
          comfyRoot: ctx.comfyRoot,
          gitExe: ctx.gitExe,
          items: Array.isArray(items) ? items : [],
          settings: ctx.settings
        });
      } catch (error) {
        return { ok: false, code: error.code || 'FAILED', message: error.message, updates: {} };
      }
    });

    ipcMain.handle('custom-node-update-all', (event, settings, dirNames) => runExtensionTask(async () => {
      const ctx = customNodeContext(settings);
      const targets = (Array.isArray(dirNames) ? dirNames : []).filter(name => typeof name === 'string' && name);
      const updated = [];
      const failed = [];

      for (const dirName of targets) {
        sendLog(`[Extensions] Updating ${dirName} (${updated.length + failed.length + 1}/${targets.length})`, 'system');
        try {
          const result = await customNodes.update({
            comfyRoot: ctx.comfyRoot,
            gitExe: ctx.gitExe,
            pythonExe: ctx.pythonExe,
            settings: ctx.settings,
            dirName,
            onLog: line => sendLog(`[Extensions] ${line}`, 'info')
          });
          if (result.changed) updated.push(dirName);
        } catch (error) {
          console.error('[Extensions] update failed:', dirName, error);
          sendLog(`[Extensions] ${dirName}: ${error.message}`, 'error');
          failed.push({ dirName, code: error.code || 'FAILED', message: error.message });
        }
      }

      customNodes.forgetUpdates();
      sendLog(`[Extensions] Bulk update finished: ${updated.length} updated, ${failed.length} failed`, 'system');
      return { ok: true, updated, failed };
    }));

    ipcMain.handle('custom-node-refs', async (event, settings, dirName) => {
      try {
        const ctx = customNodeContext(settings);
        return await customNodes.refs({ comfyRoot: ctx.comfyRoot, gitExe: ctx.gitExe, dirName });
      } catch (error) {
        return { ok: false, code: error.code || 'FAILED', message: error.message, tags: [] };
      }
    });

    ipcMain.handle('custom-node-checkout', (event, settings, dirName, targetRef) => runExtensionTask(async () => {
      const ctx = customNodeContext(settings);
      sendLog(`[Extensions] Checking out ${targetRef} in ${dirName}`, 'system');
      const result = await customNodes.checkout({
        comfyRoot: ctx.comfyRoot,
        gitExe: ctx.gitExe,
        pythonExe: ctx.pythonExe,
        settings: ctx.settings,
        dirName,
        ref: targetRef,
        onLog: line => sendLog(`[Extensions] ${line}`, 'info')
      });
      return result;
    }));

    ipcMain.handle('custom-nodes-registry', async (event, query, page) => {
      try {
        return await customNodes.searchRegistry({ query, page });
      } catch (error) {
        return { ok: false, code: error.code || 'FAILED', message: error.message, items: [] };
      }
    });
};

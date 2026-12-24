'use strict';

// Workflow library IPC. Deletion goes through shell.trashItem — launcher-made
// mess is recoverable, user work is never hard-deleted here. When ComfyUI is
// running, /object_info upgrades the api export and the missing-node scan from
// "best effort" to exact; offline the service degrades honestly (loose counts,
// unknown flags) instead of pretending.
const workflow = require('../workflow-service.cjs');

module.exports = function register(ctx) {
    const { ipcMain, shell } = require('electron');
    const { mergeWithSavedSettings, getComfyDir, getRuntimePort } = ctx;

    const dirOf = (settings) => getComfyDir(mergeWithSavedSettings(settings || {}));

    async function objectInfo(settings) {
        try {
            const effective = mergeWithSavedSettings(settings || {});
            const portService = require('../port-service.cjs');
            const { netFetch } = require('../net-fetch.cjs');
            // follow the runtime port when the session stepped away from 8188
            const port =
                (typeof getRuntimePort === 'function' && getRuntimePort()) ||
                portService.resolvePort(effective.customArgs);
            const response = await netFetch(`http://127.0.0.1:${port}/object_info`, {
                allowInternal: true,
                signal: AbortSignal.timeout(4000)
            });
            if (!response.ok) return null;
            return await response.json();
        } catch (_error) {
            return null; // server not up — degrade to the offline path
        }
    }

    ipcMain.handle('workflow-list', async (event, settings) => {
        try {
            return workflow.list(dirOf(settings));
        } catch (error) {
            return { ok: false, message: error.message, items: [], categories: [] };
        }
    });

    ipcMain.handle('workflow-import', async (event, settings, sourcePath, category) => {
        try {
            return {
                ok: true,
                file: workflow.importFile(dirOf(settings), String(sourcePath || ''), category || '')
            };
        } catch (error) {
            return { ok: false, message: error.message };
        }
    });

    ipcMain.handle('workflow-rename', async (event, settings, file, newName) => {
        try {
            return { ok: true, file: workflow.rename(dirOf(settings), file, newName) };
        } catch (error) {
            return { ok: false, message: error.message };
        }
    });

    ipcMain.handle('workflow-delete', async (event, settings, file) => {
        try {
            const target = workflow.resolveForDelete(dirOf(settings), file);
            const result = await shell.trashItem(target);
            if (result && result.partial) return { ok: false, message: '部分删除失败，请到系统回收站确认' };
            return { ok: true, trashed: true };
        } catch (error) {
            return { ok: false, message: error.message };
        }
    });

    ipcMain.handle('workflow-category-create', async (event, settings, category) => {
        try {
            workflow.createCategory(dirOf(settings), category);
            return { ok: true };
        } catch (error) {
            return { ok: false, message: error.message };
        }
    });

    ipcMain.handle('workflow-export-api', async (event, settings, file, destDir) => {
        try {
            const info = await objectInfo(settings);
            const result = workflow.exportApi(dirOf(settings), file, info, destDir || '');
            return { ok: true, path: result.path, loose: result.loose };
        } catch (error) {
            return { ok: false, message: error.message };
        }
    });

    ipcMain.handle('workflow-scan-plugins', async (event, settings, file) => {
        try {
            const used = workflow.classTypes(dirOf(settings), file);
            const info = await objectInfo(settings);
            if (!info) return { ok: true, used, missing: [], unknown: true };
            const missing = used.filter((type) => !Object.prototype.hasOwnProperty.call(info, type));
            return { ok: true, used, missing, unknown: false };
        } catch (error) {
            return { ok: false, message: error.message };
        }
    });
};

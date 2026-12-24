'use strict';

// External model library management (extra_model_paths.yaml).
const fs = require('fs');
const path = require('path');
const modelPaths = require('../model-path-service.cjs');

module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const { sendLog, getComfyDir, mergeWithSavedSettings } = ctx;

    function comfySource(settings) {
        const effective = mergeWithSavedSettings(settings || {});
        const comfyDir = getComfyDir(effective);
        return { comfyDir, source: path.join(comfyDir, 'ComfyUI') };
    }

    function readLibraries(settings) {
        const effective = mergeWithSavedSettings(settings || {});
        return Array.isArray(effective.modelLibraries) ? effective.modelLibraries : [];
    }

    // List libraries + whether the yaml is currently in sync.
    ipcMain.handle('models-list', async (event, settings) => {
        try {
            const { source } = comfySource(settings);
            const blocks = modelPaths.currentBlocks(source);
            return {
                ok: true,
                libraries: readLibraries(settings),
                ...blocks,
                sourceExists: fs.existsSync(source)
            };
        } catch (error) {
            return { ok: false, code: error.code || 'FAILED', message: error.message, libraries: [] };
        }
    });

    // Add a library: select folder already done in renderer; here we discover +
    // hand back the entry to store. The renderer persists via save-settings.
    ipcMain.handle('models-add', async (event, settings, basePath, name) => {
        try {
            const dir = String(basePath || '').trim();
            if (!dir || !fs.existsSync(dir)) return { ok: false, code: 'NOT_FOUND', message: '目录不存在' };
            const mapping = modelPaths.discover(dir);
            const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
            const library = {
                id,
                name: String(name || path.basename(dir) || 'library').trim(),
                basePath: dir,
                enabled: true,
                mapping
            };
            const libraries = [...readLibraries(settings), library];
            return { ok: true, library, libraries, discovered: Object.keys(mapping).length };
        } catch (error) {
            return { ok: false, code: error.code || 'FAILED', message: error.message };
        }
    });

    // Re-run discovery for an existing library (folder contents changed).
    ipcMain.handle('models-rescan', async (event, settings, id) => {
        try {
            const libraries = readLibraries(settings).map((library) =>
                library.id === id ? { ...library, mapping: modelPaths.discover(library.basePath) } : library
            );
            return { ok: true, libraries };
        } catch (error) {
            return {
                ok: false,
                code: error.code || 'FAILED',
                message: error.message,
                libraries: readLibraries(settings)
            };
        }
    });

    // Apply: regenerate extra_model_paths.yaml from the stored libraries.
    ipcMain.handle('models-apply', async (event, settings, payload) => {
        try {
            const { source } = comfySource(settings);
            if (!fs.existsSync(source))
                return { ok: false, code: 'NO_COMFY', message: '未找到 ComfyUI 安装目录' };
            const libraries =
                payload && Array.isArray(payload.libraries) ? payload.libraries : readLibraries(settings);
            const force = Boolean(payload && payload.force);
            const result = modelPaths.apply(source, libraries, { force });
            if (result.ok) sendLog(`[Models] 已写入 ${result.file}（${result.libraries} 个库）`, 'system');
            else sendLog(`[Models] ${result.message}`, 'error');
            return result;
        } catch (error) {
            return { ok: false, code: error.code || 'FAILED', message: error.message };
        }
    });
};

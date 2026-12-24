'use strict';

// Model tools IPC: duplicate scan/cleanup + metadata search/sidecar.
// Deletion always goes through shell.trashItem; the scan itself is read-only.
const path = require('path');
const fs = require('fs');
const modelTools = require('../modeltools-service.cjs');

const cancelRef = { cancelled: false };
// Files the last completed scan reported as duplicates. Deletion is limited to
// these, so the renderer can never trash an arbitrary model-extension path.
let lastScanned = new Set();
const scanKey = (file) => (process.platform === 'win32' ? file.toLowerCase() : file);

module.exports = function register(ctx) {
    const { ipcMain, shell } = require('electron');
    const { mergeWithSavedSettings, getComfyDir } = ctx;

    function modelDirs(settings) {
        const effective = mergeWithSavedSettings(settings || {});
        const comfy = getComfyDir(effective);
        const dirs = [path.join(comfy, 'ComfyUI', 'models')];
        for (const lib of effective.modelLibraries || []) {
            // Model libraries are stored as `basePath` (see settings-io / models IPC).
            if (lib && lib.enabled !== false && lib.basePath) dirs.push(String(lib.basePath));
        }
        if (effective.modelsPath) dirs.push(String(effective.modelsPath));
        return dirs;
    }

    ipcMain.handle('model-dupes-scan', async (event, settings) => {
        cancelRef.cancelled = false;
        lastScanned = new Set();
        try {
            const dirs = modelDirs(settings).filter((d) => fs.existsSync(d));
            if (!dirs.length) return { ok: false, message: '未找到模型目录，请先在设置中指定 ComfyUI 目录' };
            const result = await modelTools.findDuplicates(dirs, { cancelRef });
            lastScanned = new Set(result.groups.flatMap((group) => group.files.map(scanKey)));
            return { ok: true, ...result, dirs };
        } catch (error) {
            if (error.code === 'CANCELLED') return { ok: false, canceled: true };
            return { ok: false, message: error.message };
        }
    });

    ipcMain.handle('model-dupes-cancel', () => {
        cancelRef.cancelled = true;
        return { ok: true };
    });

    ipcMain.handle('model-dupes-delete', async (event, files) => {
        const list = Array.isArray(files) ? files : [];
        const deleted = [];
        const failed = [];
        for (const file of list) {
            const f = String(file || '');
            // only model files the last scan reported as duplicates, never arbitrary paths
            if (!modelTools.MODEL_EXT.test(f) || !fs.existsSync(f) || !lastScanned.has(scanKey(f))) {
                failed.push(f);
                continue;
            }
            try {
                await shell.trashItem(f);
                deleted.push(f);
                // stale sidecar travels with the model
                try {
                    if (fs.existsSync(modelTools.sidecarPath(f)))
                        await shell.trashItem(modelTools.sidecarPath(f));
                } catch (error) {
                    console.warn('[ModelTools] sidecar cleanup failed:', error.message);
                }
            } catch (error) {
                failed.push(f);
            }
        }
        return { ok: !failed.length, deleted: deleted.length, failed: failed.length };
    });

    ipcMain.handle('modelmeta-search', async (event, name) => modelTools.searchMeta(name));

    ipcMain.handle('modelmeta-civitai-detail', async (event, modelId) => {
        try {
            return { ok: true, versions: await modelTools.civitaiDetail(modelId) };
        } catch (error) {
            return { ok: false, message: error.message, versions: [] };
        }
    });

    ipcMain.handle('modelmeta-save', async (event, modelFile, meta) => {
        try {
            if (!modelTools.MODEL_EXT.test(String(modelFile)) || !fs.existsSync(String(modelFile))) {
                return { ok: false, message: '模型文件不存在' };
            }
            return { ok: true, path: modelTools.saveSidecar(String(modelFile), meta) };
        } catch (error) {
            return { ok: false, message: error.message };
        }
    });
};

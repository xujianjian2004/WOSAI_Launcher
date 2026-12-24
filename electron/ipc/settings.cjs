'use strict';

// Settings, environment summary and hardware stats
const fs = require('fs');
const path = require('path');
const envModel = require('../environments.cjs');
const hardwareStats = require('../hardware-stats.cjs');

module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const {
        getSettings,
        mergeWithSavedSettings,
        getComfyDir,
        describeEnvironment,
        isComfyRunning,
        configPath,
        getMainWindow
    } = ctx;

    ipcMain.handle('load-settings', async () => {
        return getSettings();
    });

    ipcMain.handle('save-settings', async (event, settings) => {
        const fs = require('fs');
        try {
            // Renderer is a trust boundary (see main.cjs). Sanitize before persisting:
            // unknown keys dropped, each field coerced to its declared type, control
            // characters stripped, mirror/proxy URLs forced to http(s). Every value
            // stored here is later fed to spawn / a generated .bat / a URL request.
            const settingsIo = require('../settings-io.cjs');
            const clean = settingsIo.sanitizeForStore(settings);
            // The renderer owns the top-level view; the environment roster is owned by
            // the backend. A partial payload (e.g. a save racing the initial settings
            // load) must never wipe it, so carry over the stored roster when missing.
            const saved = getSettings();
            const withRoster = {
                ...clean,
                environments:
                    Array.isArray(clean.environments) && clean.environments.length
                        ? clean.environments
                        : saved.environments,
                activeEnvId: clean.activeEnvId || saved.activeEnvId
            };
            // The active environment owns the paths; fold the top-level view back
            // into environments[activeEnvId] so a save round-trips consistently.
            const persisted = envModel.collapseActive(withRoster);
            // Atomic: a partially written settings file would reset the environment
            // on the next launch, so stage to a temp file then rename.
            const tmp = `${configPath}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify(persisted, null, 2), 'utf-8');
            fs.renameSync(tmp, configPath);
            if (typeof ctx.invalidateSettingsCache === 'function') ctx.invalidateSettingsCache();
            // Re-apply the proxy so the live session follows a saved change.
            if (typeof ctx.applyProxy === 'function') {
                try {
                    await ctx.applyProxy(clean);
                } catch (_e) {
                    /* proxy is best-effort */
                }
            }
            // Re-apply global hotkeys for the same reason (Astral-style hotkey_apply).
            if (typeof ctx.applyHotkeys === 'function') {
                try {
                    ctx.applyHotkeys(persisted);
                } catch (_e) {
                    /* hotkeys are best-effort */
                }
            }
            // comfyDir may have moved: refresh the git safe.directory block.
            if (typeof ctx.applyGitSafeDir === 'function') {
                try {
                    ctx.applyGitSafeDir();
                } catch (_e) {
                    /* best-effort */
                }
            }
            return true;
        } catch (e) {
            console.error('Failed to save settings:', e);
            return false;
        }
    });

    // ── settings portability (Astral-style settings_import/export) ──────────
    // Export writes the whitelisted JSON; import returns the SANITIZED blob to
    // the renderer, which merges through the normal save path (so collapseActive
    // / roster ownership rules keep applying). Nothing is written here directly.
    ipcMain.handle('settings-export', async () => {
        const { dialog, app } = require('electron');
        const settingsIo = require('../settings-io.cjs');
        try {
            const stamp = new Date().toISOString().slice(0, 10);
            const result = await dialog.showSaveDialog(getMainWindow(), {
                title: '导出配置',
                defaultPath: path.join(app.getPath('desktop'), `wosai-settings-${stamp}.json`),
                filters: [{ name: 'JSON', extensions: ['json'] }]
            });
            if (result.canceled || !result.filePath) return { ok: false, canceled: true };
            fs.writeFileSync(
                result.filePath,
                JSON.stringify(settingsIo.buildExport(getSettings()), null, 2),
                'utf8'
            );
            return { ok: true, path: result.filePath };
        } catch (error) {
            return { ok: false, message: error.message };
        }
    });

    ipcMain.handle('settings-import', async () => {
        const { dialog } = require('electron');
        const settingsIo = require('../settings-io.cjs');
        try {
            const result = await dialog.showOpenDialog(getMainWindow(), {
                title: '导入配置',
                properties: ['openFile'],
                filters: [{ name: 'JSON', extensions: ['json'] }]
            });
            if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
            const text = fs.readFileSync(result.filePaths[0], 'utf8');
            const parsed = settingsIo.parseImport(text);
            if (!parsed.ok) return parsed;
            return { ok: true, settings: parsed.settings };
        } catch (error) {
            return { ok: false, message: error.message };
        }
    });

    ipcMain.handle('get-environment-info', async (event, settings) => {
        try {
            require('../stall-probe.cjs').markOp('get-environment-info');
        } catch (_e) {}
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
        // While ComfyUI runs, the probed runtime port wins: the launch step may
        // have moved off a busy 8188, and customArgs would still name the old one.
        const live = typeof ctx.getRuntimePort === 'function' ? ctx.getRuntimePort() : 0;
        if (live) return live;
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

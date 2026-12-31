'use strict';

// Multi-environment management. Every mutation persists the full settings file
// (collapsing the active env's paths) and, when the active environment changes,
// clears the auto-detect cache so resolvers re-read the new install.
const fs = require('fs');
const path = require('path');
const envModel = require('../environments.cjs');
const environment = require('../environment.cjs');

module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const {
        getSettings,
        configPath,
        sendLog,
        resetComfyDirCache,
        getComfyDir,
        describeEnvironment,
        invalidateSettingsCache,
        applyGitSafeDir
    } = ctx;

    // Persist a mutated settings object, collapsing the active env's paths into it.
    // expandActive first is essential after an active-id change (switch / remove):
    // `next` still carries the PREVIOUS active env's top-level paths, and collapsing
    // it directly would copy those stale paths into the newly active environment.
    function persist(next) {
        try {
            const stored = envModel.collapseActive(envModel.expandActive(next));
            const tmp = `${configPath}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify(stored, null, 2), 'utf-8');
            fs.renameSync(tmp, configPath);
            if (typeof invalidateSettingsCache === 'function') invalidateSettingsCache();
            // The pack root may have just moved (switch/remove): re-scope the git
            // safe.directory env block so later children ask about the NEW pack.
            if (typeof applyGitSafeDir === 'function') {
                try {
                    applyGitSafeDir();
                } catch (_e) {
                    /* best-effort */
                }
            }
            return envModel.expandActive(stored);
        } catch (error) {
            sendLog(`[Env] 保存失败：${error.message}`, 'error');
            return null;
        }
    }

    function comfyRunning() {
        return typeof ctx.isComfyRunning === 'function' && ctx.isComfyRunning();
    }

    const SAVE_FAILED = { ok: false, code: 'SAVE_FAILED', message: '保存环境配置失败，请检查配置目录权限' };
    const COMFY_RUNNING_SWITCH = {
        ok: false,
        code: 'COMFY_RUNNING',
        message: '请先停止运行中的 ComfyUI 再切换环境'
    };
    const COMFY_RUNNING_REMOVE = {
        ok: false,
        code: 'COMFY_RUNNING',
        message: '请先停止运行中的 ComfyUI 再删除当前环境'
    };

    function publicList() {
        const { environments, activeEnvId } = envModel.list(getSettings());
        return environments.map((e) => ({
            id: e.id,
            name: e.name,
            comfyDir: e.comfyDir,
            pythonPath: e.pythonPath,
            active: e.id === activeEnvId,
            // Light presence flag so the switcher can mark a broken install.
            installed: Boolean(e.comfyDir) && fs.existsSync(path.join(e.comfyDir, 'ComfyUI', 'main.py'))
        }));
    }

    ipcMain.handle('env-list', async () => {
        const { activeEnvId } = envModel.list(getSettings());
        return { ok: true, activeEnvId, environments: publicList() };
    });

    // Add from a picked folder (or the current detection) without switching.
    ipcMain.handle('env-add', async (event, payload) => {
        const p = payload || {};
        const comfyDir = String(p.comfyDir || '').trim();
        if (!comfyDir) return { ok: false, code: 'NO_DIR', message: '请选择 ComfyUI 安装目录' };
        if (
            !fs.existsSync(path.join(comfyDir, 'ComfyUI', 'main.py')) &&
            !environment.looksLikeComfyRoot(comfyDir, fs)
        ) {
            return { ok: false, code: 'NOT_COMFY', message: '该目录下未找到 ComfyUI/main.py' };
        }
        const next = envModel.addEnvironment(getSettings(), {
            name: p.name,
            comfyDir,
            pythonPath: p.pythonPath,
            gitPath: p.gitPath
        });
        const saved = persist(next);
        if (!saved) return SAVE_FAILED;
        sendLog(`[Env] 新增环境：${p.name || comfyDir}`, 'system');
        return {
            ok: true,
            activeEnvId: envModel.list(saved).activeEnvId,
            environments: publicList()
        };
    });

    ipcMain.handle('env-set-active', async (event, id) => {
        if (comfyRunning()) return COMFY_RUNNING_SWITCH;
        const before = getSettings();
        const next = envModel.setActive(before, String(id || ''));
        const expanded = persist(next);
        if (!expanded) return SAVE_FAILED;
        resetComfyDirCache();
        const active = expanded.environments.find((e) => e.id === expanded.activeEnvId);
        const info = describeEnvironment(getComfyDir(expanded), expanded);
        sendLog(`[Env] 切换到环境：${active ? active.name : expanded.activeEnvId}`, 'system');
        return {
            ok: true,
            activeEnvId: expanded.activeEnvId,
            environments: publicList(),
            settings: expanded,
            comfyVersion: info.python.executable ? { layout: info.layout } : null
        };
    });

    ipcMain.handle('env-remove', async (event, id) => {
        const settings = getSettings();
        const list = envModel.list(settings);
        if (list.environments.length <= 1) {
            return { ok: false, code: 'LAST_ENV', message: '至少保留一个环境' };
        }
        const target = String(id || '');
        if (comfyRunning() && target === list.activeEnvId) return COMFY_RUNNING_REMOVE;
        const next = envModel.removeEnvironment(settings, target);
        const saved = persist(next);
        if (!saved) return SAVE_FAILED;
        resetComfyDirCache();
        return {
            ok: true,
            activeEnvId: envModel.list(saved).activeEnvId,
            environments: publicList()
        };
    });

    ipcMain.handle('env-rename', async (event, id, name) => {
        const next = envModel.renameEnvironment(getSettings(), String(id || ''), name);
        const saved = persist(next);
        if (!saved) return SAVE_FAILED;
        return { ok: true, environments: publicList() };
    });
};

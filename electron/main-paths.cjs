'use strict';

/** ComfyUI install-root resolution and interpreter/git probes for the main process. */

const path = require('path');
const environment = require('./environment.cjs');

function createPathResolver({ getLauncherDir, getSettings, mergeWithSavedSettings }) {
    // 缓存 ComfyUI 目录路径，避免重复检测和日志输出（仅用于自动检测）
    let _cachedComfyDir = null;
    function resetComfyDirCache() {
        _cachedComfyDir = null;
    }

    /**
     * Get the ComfyUI install root (the directory that contains `ComfyUI/`).
     *
     * - Explicit `comfyDir` setting wins, so a Desktop install can be targeted
     *   from any launcher location.
     * - Otherwise auto-detect the launcher root / launcher subdirectory layout.
     *   Detection looks for `ComfyUI/main.py`, not just a folder named "ComfyUI",
     *   because Desktop installs are themselves often named "ComfyUI".
     */
    function getComfyDir(settings) {
        const fs = require('fs');
        const launcherDir = getLauncherDir();
        // Fall back through the (cached) settings so a fresh call never re-reads the
        // file from disk; only the multi-environment model decides the active install.
        const configured =
            settings && typeof settings.comfyDir === 'string' && settings.comfyDir.trim()
                ? settings.comfyDir.trim()
                : String(getSettings().comfyDir || '').trim();

        if (configured) {
            const configuredPath = path.resolve(configured);
            const usable =
                environment.looksLikeComfyRoot(configuredPath, fs) ||
                environment.isDir(fs, path.join(configuredPath, 'ComfyUI'));
            if (usable) {
                // Also accepts the ComfyUI source folder and normalizes it to its parent.
                return environment.resolveComfyDir(launcherDir, configured, fs);
            }
        }

        if (_cachedComfyDir) {
            return _cachedComfyDir;
        }

        console.log('[Path] Detecting ComfyUI location...');
        console.log('[Path] Launcher dir:', launcherDir);
        console.log('[Path] Parent dir:', path.dirname(launcherDir));
        if (configured) {
            console.warn('[Path] Configured comfyDir is not a valid install root, ignoring:', configured);
        }

        _cachedComfyDir = environment.resolveComfyDir(launcherDir, '', fs);
        console.log('[Path] Using ComfyUI root:', _cachedComfyDir);
        return _cachedComfyDir;
    }

    /**
     * Resolved interpreter / git information for the current environment.
     */
    function describeEnvironment(comfyDir, settings) {
        return environment.describe(comfyDir, settings || {}, require('fs'), process.env);
    }

    /**
     * Neutralize git "detected dubious ownership" for every child we spawn, scoped
     * to the active pack directory via GIT_CONFIG_* env vars (never the user's
     * global gitconfig, never the `*` wildcard). Must re-run whenever settings or
     * the active environment change; all service run() helpers copy process.env.
     */
    function applyGitSafeDir() {
        try {
            require('./git-safe-dir.cjs').applySafeDirEnv(process.env, getComfyDir(getSettings()));
        } catch (error) {
            console.error('[git-safe-dir] apply failed:', error);
        }
    }

    function resolvePythonForSettings(settings) {
        const effectiveSettings = mergeWithSavedSettings(settings);
        const comfyDir = getComfyDir(effectiveSettings);
        const fs = require('fs');
        const info = describeEnvironment(comfyDir, effectiveSettings);
        return {
            effectiveSettings,
            comfyDir,
            info,
            pythonExe: info.python.executable,
            pythonReady: Boolean(info.python.executable) && fs.existsSync(info.python.executable)
        };
    }

    return {
        resetComfyDirCache,
        getComfyDir,
        describeEnvironment,
        applyGitSafeDir,
        resolvePythonForSettings
    };
}

module.exports = { createPathResolver };

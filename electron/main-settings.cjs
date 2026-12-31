'use strict';

/** Settings persistence with mtime+size memoization on the hot path. */

const envModel = require('./environments.cjs');

function createSettingsStore({ getLauncherDir }) {
    const configPath = require('path').join(getLauncherDir(), 'launcher-settings.json');
    // Default settings — single source shared with the renderer (electron/defaults.json).
    const defaultSettings = require('./defaults.json');

    // Merge settings coming from the UI with the saved configuration. Empty path
    // fields in the UI must not erase a saved override (e.g. comfyDir) during a
    // race with the initial settings load.
    function mergeWithSavedSettings(settings) {
        const merged = getSettings();
        for (const [key, value] of Object.entries(settings || {})) {
            if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
            if (value === undefined || value === null) continue;
            if (
                typeof value === 'string' &&
                value.trim() === '' &&
                typeof merged[key] === 'string' &&
                merged[key].trim() !== ''
            ) {
                continue;
            }
            merged[key] = value;
        }
        return merged;
    }

    // getSettings is on the hot path (hardware poll every 5s, and every IPC handler
    // that resolves the environment). Reading + parsing the JSON synchronously on the
    // main thread costs ~0.15ms on a fast disk but can spike to tens of ms on a slow
    // / portable / antivirus-scanned drive. Memoize by file mtime+size so repeated
    // calls in a burst (or between saves) are free, and invalidate explicitly on our
    // own writes so a same-millisecond save is never missed.
    let _settingsCache = { mtimeMs: -1, size: -1, value: null };
    function invalidateSettingsCache() {
        _settingsCache = { mtimeMs: -1, size: -1, value: null };
    }

    // Helper: Get settings with defaults
    function getSettings() {
        const fs = require('fs');
        let stat = null;
        try {
            stat = fs.statSync(configPath);
        } catch (_e) {
            stat = null;
        }

        // No settings file yet: cheap defaults, no read.
        if (!stat) {
            return envModel.expandActive({ ...defaultSettings });
        }

        let parsed;
        if (
            _settingsCache.value &&
            _settingsCache.mtimeMs === stat.mtimeMs &&
            _settingsCache.size === stat.size
        ) {
            parsed = _settingsCache.value;
        } else {
            try {
                parsed = { ...defaultSettings, ...JSON.parse(fs.readFileSync(configPath, 'utf-8')) };
                _settingsCache = { mtimeMs: stat.mtimeMs, size: stat.size, value: parsed };
            } catch (e) {
                console.error('Failed to load settings:', e);
                // Don't poison the cache with defaults on a transient parse error: fall back
                // for this call only, so the next correct read is picked up.
                return envModel.expandActive({ ...defaultSettings });
            }
        }
        // expandActive is ~0.0001ms and returns a fresh object, so callers (merge…) may
        // mutate the result without touching the cached parsed value.
        return envModel.expandActive(parsed);
    }

    return { configPath, getSettings, mergeWithSavedSettings, invalidateSettingsCache };
}

module.exports = { createSettingsStore };

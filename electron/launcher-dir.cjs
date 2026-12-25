'use strict';

const path = require('path');

/**
 * Get the launcher directory path
 * - Development: launcher/electron -> launcher
 * - Packaged NSIS: win-unpacked/resources -> win-unpacked (use process.resourcesPath)
 * - Packaged Portable: uses PORTABLE_EXECUTABLE_DIR environment variable
 *
 * `app` and `dirname` are injected so the same logic can be exercised in a vm
 * harness with different packaging layouts.
 */
function createLauncherDir({ app, dirname, env }) {
    return function getLauncherDir() {
        if (app.isPackaged) {
            // For portable exe, Electron sets PORTABLE_EXECUTABLE_DIR to the actual exe location
            // This is more reliable than app.getPath('exe') which can return the temp extraction path
            const portableDir = env.PORTABLE_EXECUTABLE_DIR;
            if (portableDir) {
                console.log('[Path] Using PORTABLE_EXECUTABLE_DIR:', portableDir);
                return portableDir;
            }

            // Fallback for NSIS installer or if PORTABLE_EXECUTABLE_DIR is not set
            const exePath = app.getPath('exe');
            console.log('[Path] Using exe path:', path.dirname(exePath));
            return path.dirname(exePath);
        } else {
            // In development, dirname is launcher/electron
            return path.join(dirname, '..');
        }
    };
}

module.exports = { createLauncherDir };

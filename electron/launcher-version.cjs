'use strict';

/**
 * Launcher version + build date. Prefers build-info.json (generated during
 * build), falling back to package.json with its mtime as the build date.
 */
const fs = require('fs');
const path = require('path');

function readLauncherVersion({ baseDir, appVersion = '' }) {
    try {
        // Try to read build-info.json first (generated during build)
        const buildInfoPath = path.join(baseDir, '../build-info.json');
        if (fs.existsSync(buildInfoPath)) {
            const buildInfo = JSON.parse(fs.readFileSync(buildInfoPath, 'utf-8'));
            console.log('[Launcher Version] From build-info.json:', buildInfo);
            return {
                version: buildInfo.version,
                buildDate: buildInfo.buildDate
            };
        }

        // Fallback: read package.json and use file mtime
        console.log('[Launcher Version] build-info.json not found, using package.json fallback');
        const packageJsonPath = path.join(baseDir, '../package.json');
        const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'));
        const stats = fs.statSync(packageJsonPath);
        const formattedDate = stats.mtime.toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-');

        return {
            version: packageJson.version,
            buildDate: formattedDate
        };
    } catch (error) {
        console.error('Failed to read launcher version:', error);
        return {
            version: appVersion,
            buildDate: ''
        };
    }
}

module.exports = { readLauncherVersion };

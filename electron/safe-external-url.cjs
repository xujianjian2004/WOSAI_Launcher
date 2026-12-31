'use strict';

/**
 * Single URL gate for every value that reaches shell.openExternal.
 *
 * Parse rather than prefix-match: `startsWith('http')` also accepts
 * `httpfoo:...` / `httpsomething`, which the OS handler may resolve to an
 * arbitrary protocol. Only absolute http(s) URLs are allowed through.
 */
function safeExternalUrl(value) {
    let parsed;
    try {
        parsed = new URL(String(value || ''));
    } catch (_error) {
        return '';
    }
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : '';
}

const { fileURLToPath } = require('url');
const path = require('path');

/**
 * True only for a file: URL that resolves inside the app's own dist root.
 *
 * `url.pathname` is not a filesystem path on Windows (`/D:/...`), so resolving it
 * with path.resolve() produces `D:\D:\...` and wrongly rejects every internal
 * navigation. fileURLToPath() performs the platform-correct conversion; the
 * relative-path check then rejects sibling prefix collisions such as `dist-evil`.
 */
function isAppFileUrl(value, appRoot) {
    let parsed;
    try {
        parsed = new URL(String(value || ''));
    } catch (_error) {
        return false;
    }
    if (parsed.protocol !== 'file:') return false;
    let filePath;
    try {
        filePath = fileURLToPath(parsed);
    } catch (_error) {
        return false;
    }
    const rootPath = path.resolve(String(appRoot || ''));
    const relative =
        process.platform === 'win32'
            ? path.relative(rootPath.toLowerCase(), filePath.toLowerCase())
            : path.relative(rootPath, filePath);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

module.exports = { safeExternalUrl, isAppFileUrl };

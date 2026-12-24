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

module.exports = { safeExternalUrl };

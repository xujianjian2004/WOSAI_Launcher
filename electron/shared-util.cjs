'use strict';

/**
 * Leaf helpers shared across the main-process modules.
 *
 * These were copied into a dozen modules during the service split, and the
 * copies had already drifted (the accelerator list lost a host in two of the
 * three places). Keeping one definition means a fix lands everywhere.
 *
 * Deliberately dependency-free: it requires nothing but Node builtins, so any
 * module can pull it in without risking an import cycle.
 */

const fs = require('fs');

/**
 * GitHub is unreachable or slow from some networks, and a single accelerator
 * can be stale or flaky, so a clone walks through several of them before
 * falling back to the direct origin.
 */
const ACCELERATOR_HOSTS = Object.freeze([
    'https://ghfast.top/',
    'https://gh-proxy.com/',
    'https://ghproxy.net/'
]);

/** Throw an Error carrying a machine-readable `code` for the IPC layer. */
function fail(code, message) {
    const error = new Error(message);
    error.code = code;
    throw error;
}

/** `statSync` that answers false instead of throwing for a missing path. */
function isDir(fsImpl, target) {
    try {
        return Boolean(target) && fsImpl.statSync(target).isDirectory();
    } catch (_error) {
        return false;
    }
}

/** `statSync` that answers false instead of throwing for a missing path. */
function isFile(fsImpl, target) {
    try {
        return Boolean(target) && fsImpl.statSync(target).isFile();
    } catch (_error) {
        return false;
    }
}

/** First non-blank line of a command's output, for single-line summaries. */
function firstLine(text) {
    return (
        String(text || '')
            .split(/\r?\n/)
            .find((line) => line.trim()) || ''
    );
}

/**
 * Windows keeps a directory busy for a while after a process wrote into it
 * (antivirus, indexer), so `rmSync` can fail with EPERM even though nothing of
 * ours holds the folder. Retry briefly, then report whether it is gone.
 */
async function removeDirQuiet(dir) {
    for (let attempt = 0; attempt < 10; attempt += 1) {
        try {
            fs.rmSync(dir, { recursive: true, force: true });
        } catch (_error) {
            /* locked, retry */
        }
        if (!fs.existsSync(dir)) return true;
        await new Promise((resolve) => setTimeout(resolve, 400));
    }
    return !fs.existsSync(dir);
}

/** PEP 503 name normalisation, so `Foo_Bar` and `foo-bar` compare equal. */
function normalizePackageName(name) {
    return String(name || '')
        .trim()
        .toLowerCase()
        .replace(/[-_.]+/g, '-');
}

module.exports = {
    ACCELERATOR_HOSTS,
    fail,
    isDir,
    isFile,
    firstLine,
    removeDirQuiet,
    normalizePackageName
};

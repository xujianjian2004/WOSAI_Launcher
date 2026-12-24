'use strict';

/**
 * git "dubious ownership" neutralization, scoped to the pack directory.
 *
 * Zip-extracted packs keep the pack-author's file SIDs, so git (>=2.38.1,
 * CVE-2022-24765 hardening) refuses every repo under the pack with
 * "detected dubious ownership". The MieMie deployment logs show this as
 * hundreds of fatal lines per scan — the whole Chinese pack ecosystem has
 * this bug and none of them fixed it, so this is our differentiator.
 *
 * Approach: never touch the user's global gitconfig, never use the `*`
 * wildcard. Instead inject per-process config via the GIT_CONFIG_COUNT
 * mechanism (git >= 2.31), listing ONLY the pack root and its children, in
 * both slash forms because Git for Windows matches the pattern against its
 * normalized forward-slash path. The variables are inherited by every git
 * child process of the launcher AND by the ComfyUI process (so ComfyUI-Manager
 * and plugin tools calling git themselves see the same allowance).
 */

const ENV_KEYS = [
    'GIT_CONFIG_COUNT',
    'GIT_CONFIG_KEY_0',
    'GIT_CONFIG_VALUE_0',
    'GIT_CONFIG_KEY_1',
    'GIT_CONFIG_VALUE_1',
    'GIT_CONFIG_KEY_2',
    'GIT_CONFIG_VALUE_2',
    'GIT_CONFIG_KEY_3',
    'GIT_CONFIG_VALUE_3'
];

/**
 * Patterns covering the pack: exact dir + `<dir>/*` wildcard, each in native
 * backslash and forward-slash spelling. Empty/blank root → no patterns.
 */
function safeDirPatterns(comfyDir) {
    const raw = String(comfyDir || '')
        .trim()
        .replace(/[\\/]+$/, '');
    if (!raw) return [];
    const forward = raw.replace(/\\/g, '/');
    const back = forward.replace(/\//g, '\\');
    return [forward, `${forward}/*`, back, `${back}\\*`];
}

/**
 * Apply to an env object (returns it for chaining). Always re-derives the
 * block, so switching environments replaces the old pack's patterns instead
 * of stacking (the "copy before mutating" rule).
 */
function applySafeDirEnv(env, comfyDir) {
    for (const key of ENV_KEYS) delete env[key];
    const patterns = safeDirPatterns(comfyDir);
    if (!patterns.length) return env;
    env.GIT_CONFIG_COUNT = String(patterns.length);
    patterns.forEach((value, index) => {
        env[`GIT_CONFIG_KEY_${index}`] = 'safe.directory';
        env[`GIT_CONFIG_VALUE_${index}`] = value;
    });
    return env;
}

/**
 * Neutralize a value before it is interpolated into a cmd.exe batch line.
 * Strips CR/LF/NUL and the characters that break out of a `set "X=…"` quote or
 * run as a command separator / variable expansion unquoted — `"`, `%`, `&`,
 * `^`, `|`, `<`, `>`. Legit ComfyUI paths / mirror URLs never contain these.
 */
function cmdSafe(value) {
    return String(value == null ? '' : value)
        .replace(/[\r\n\u0000]+/g, '')
        .replace(/["%&^|<>]/g, '');
}

/**
 * cmd.exe `set` lines for the terminal window, so the user's own git runs in
 * the activated environment do not hit dubious ownership either. Values are
 * quoted; git reads them verbatim as data.
 */
function safeDirBatchLines(comfyDir) {
    const patterns = safeDirPatterns(comfyDir);
    if (!patterns.length) return [];
    const lines = [`set "GIT_CONFIG_COUNT=${patterns.length}"`];
    patterns.forEach((value, index) => {
        lines.push(`set "GIT_CONFIG_KEY_${index}=safe.directory"`);
        lines.push(`set "GIT_CONFIG_VALUE_${index}=${cmdSafe(value)}"`);
    });
    return lines;
}

module.exports = { safeDirPatterns, applySafeDirEnv, safeDirBatchLines, cmdSafe, ENV_KEYS };

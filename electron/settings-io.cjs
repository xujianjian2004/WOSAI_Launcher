'use strict';

/**
 * Settings portability (Astral-style settings_import/export): one JSON file
 * carries the network / launch / hotkey preferences between machines.
 *
 * The whitelist is the whole point: an imported file must never smuggle in
 * unknown keys, hostile types, or a rogue environment roster — those stay on
 * the machine that made them. Only scalar preferences are applied, and every
 * value is type-checked before it reaches the store.
 */

const { validateAccelerator } = require('./hotkey-service.cjs');

const SCHEMA = {
    customArgs: 'string',
    useGithubMirror: 'bool',
    githubMirrorUrl: 'string',
    // githubToken deliberately NOT exportable: a portable JSON file should never
    // carry a credential; the user pastes it on the target machine instead.
    usePypiMirror: 'bool',
    pypiMirrorUrl: 'string',
    useHfMirror: 'bool',
    hfMirrorUrl: 'string',
    useProxy: 'bool',
    proxyUrl: 'string',
    snapshotBeforeUpdate: 'bool',
    restoreSafetyBackup: 'bool',
    hotkeyToggleWindow: 'accel',
    hotkeyStartStop: 'accel'
};

const FILE_KIND = 'wosai-launcher-settings';

/** Take only whitelisted, well-typed values out of (or into) a settings blob. */
function sanitize(input) {
    const out = {};
    const src = input && typeof input === 'object' ? input : {};
    for (const [key, kind] of Object.entries(SCHEMA)) {
        const value = src[key];
        if (value === undefined || value === null) continue;
        if (kind === 'string' && typeof value === 'string') out[key] = value.slice(0, 500);
        else if (kind === 'bool' && typeof value === 'boolean') out[key] = value;
        else if (kind === 'accel') {
            if (value === '') out[key] = '';
            else {
                const combo = validateAccelerator(value);
                if (combo) out[key] = combo;
            }
        }
    }
    return out;
}

function buildExport(settings) {
    return {
        kind: FILE_KIND,
        version: 1,
        exportedAt: new Date().toISOString(),
        settings: sanitize(settings)
    };
}

// ── save-path sanitizer (the renderer trust boundary) ──────────────────────────
// Every value persisted here is later consumed by spawn / execFile / a generated
// .bat or a URL request (comfyDir, gitPath, pythonPath, mirror/proxy URLs,
// customArgs, launchPreset). main.cjs declares the renderer a trust boundary, so
// before anything reaches disk we: drop unknown keys, coerce each known field to
// its declared type, strip control characters, cap length, and require
// mirror/proxy URLs to be http(s) (an `ext::` / `gopher:` value there is a code
// execution primitive). Environments/activeEnvId keep their existing collapse +
// normalize path (environments.cjs), which already rebuilds each entry from a
// fixed key set — so here they are only passed through (or carried over by the
// caller when absent).

const CONTROL_CHARS = /[\u0000-\u001F\u007F\u2028\u2029]/g;
const PATH_FIELDS = ['comfyDir', 'pythonPath', 'gitPath', 'modelsPath', 'wosaiPluginPath'];
const URL_FIELDS = ['githubMirrorUrl', 'pypiMirrorUrl', 'hfMirrorUrl', 'proxyUrl'];
const BOOL_FIELDS = [
    'useGithubMirror',
    'useGitHubProxy',
    'usePypiMirror',
    'useHfMirror',
    'useProxy',
    'snapshotBeforeUpdate',
    'restoreSafetyBackup'
];
// updateChannel is a GitHub release TAG, not a fixed enum (apiUrls encodes it), so
// accept a safe tag identifier rather than a hard {stable,dev} list.
const UPDATE_CHANNEL_RE = /^[A-Za-z0-9._\-]{1,40}$/;

function cleanString(value, max) {
    if (typeof value !== 'string') return undefined;
    const stripped = value.replace(CONTROL_CHARS, '');
    return stripped.length > max ? stripped.slice(0, max) : stripped;
}
/** A mirror/proxy must be empty or a bare http(s) origin/path — never ext::/etc. */
function cleanUrl(value) {
    const raw = cleanString(value, 2000);
    if (raw === undefined) return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    try {
        const parsed = new URL(trimmed);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? trimmed : '';
    } catch (_error) {
        return '';
    }
}
/** Sanitize a launchPreset object: keep only its declared primitive fields. */
function cleanLaunchPreset(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const out = {};
    for (const [key, v] of Object.entries(value)) {
        if (typeof v === 'boolean') out[key] = v;
        else if (typeof v === 'string') out[key] = cleanString(v, 200) || '';
    }
    return out;
}
/** Sanitize modelLibraries: fixed fields, control-char-free, safe mapping keys. */
function cleanModelLibraries(value) {
    if (!Array.isArray(value)) return undefined;
    const out = [];
    for (const lib of value) {
        if (!lib || typeof lib !== 'object') continue;
        const mapping = {};
        if (lib.mapping && typeof lib.mapping === 'object') {
            for (const [cat, folder] of Object.entries(lib.mapping)) {
                // A key must be a plain category name (buildYaml additionally restricts
                // to CATEGORIES); the folder value is control-char-stripped.
                if (/^[A-Za-z0-9_]+$/.test(cat) && typeof folder === 'string') {
                    mapping[cat] = cleanString(folder, 1024) || '';
                }
            }
        }
        out.push({
            id: cleanString(lib.id, 64) || '',
            name: cleanString(lib.name, 120) || '',
            basePath: cleanString(lib.basePath, 4096) || '',
            enabled: lib.enabled !== false,
            mapping
        });
    }
    return out;
}

/** Full AppSettings store sanitizer. Returns a new plain object. */
function sanitizeForStore(input) {
    const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const out = {};
    for (const field of PATH_FIELDS) {
        if (typeof src[field] === 'string') out[field] = cleanString(src[field], 4096) || '';
    }
    // Only overwrite a field the payload actually carries; an absent key must fall
    // back to the stored/default value (getSettings merges { ...defaults, ...file }),
    // never be silently emptied — e.g. a partial save must not blank githubMirrorUrl
    // or force useProxy=false and disable a proxy the user left on.
    for (const field of URL_FIELDS) if (src[field] !== undefined) out[field] = cleanUrl(src[field]);
    for (const field of BOOL_FIELDS) if (src[field] !== undefined) out[field] = src[field] === true;
    if (typeof src.customArgs === 'string') out.customArgs = cleanString(src.customArgs, 2000) || '';
    if (typeof src.githubToken === 'string') out.githubToken = cleanString(src.githubToken, 512) || '';
    if (src.launchPreset !== undefined) {
        const preset = cleanLaunchPreset(src.launchPreset);
        if (preset) out.launchPreset = preset;
    }
    if (src.modelLibraries !== undefined) {
        const libs = cleanModelLibraries(src.modelLibraries);
        if (libs) out.modelLibraries = libs;
    }
    for (const field of ['hotkeyToggleWindow', 'hotkeyStartStop']) {
        if (typeof src[field] === 'string' && src[field] !== '') {
            const combo = validateAccelerator(src[field]);
            if (combo) out[field] = combo;
        } else if (src[field] === '') {
            out[field] = '';
        }
    }
    if (typeof src.updateChannel === 'string' && UPDATE_CHANNEL_RE.test(src.updateChannel))
        out.updateChannel = src.updateChannel;
    // Multi-environment roster: pass through verbatim; environments.cjs owns the
    // per-entry field whitelist when collapseActive/normalize runs next.
    if (Array.isArray(src.environments)) out.environments = src.environments;
    if (typeof src.activeEnvId === 'string') out.activeEnvId = cleanString(src.activeEnvId, 64) || '';
    return out;
}

/** Accept both the wrapped file and a bare settings object; drop junk keys. */
function parseImport(text) {
    let data;
    try {
        data = JSON.parse(text);
    } catch (_e) {
        return { ok: false, message: '不是有效的 JSON 文件' };
    }
    if (Array.isArray(data) || typeof data !== 'object' || data === null)
        return { ok: false, message: '顶层结构应为对象' };
    const source =
        data.kind === FILE_KIND && data.settings && typeof data.settings === 'object' ? data.settings : data;
    const clean = sanitize(source);
    if (!Object.keys(clean).length) return { ok: false, message: '文件中没有可导入的已知设置项' };
    return { ok: true, settings: clean };
}

module.exports = { SCHEMA, FILE_KIND, sanitize, sanitizeForStore, buildExport, parseImport };

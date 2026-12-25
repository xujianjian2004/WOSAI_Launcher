'use strict';

/**
 * Resolve the six dashboard quick-entry directories.
 *
 * ComfyUI Desktop splits user data out of the install: its own settings
 * (`%APPDATA%/Comfy Desktop/settings.json`) point input/output/models at a
 * sibling `ComfyUI-Shared/` folder and pass `--input-directory`,
 * `--output-directory` and `--extra-model-paths-config` when launching.
 * A launcher that only looks under `<install>/ComfyUI/{input,output,models}`
 * opens empty placeholder folders (or misses models stored in the shared
 * folder), so resolution scans, in order:
 *
 *   1. Desktop's recorded paths (`inputDir`, `outputDir`, `modelsDirs`).
 *   2. `ComfyUI-Shared/` candidates next to the install root.
 *   3. The local `ComfyUI/{input,output,models}` defaults.
 *
 * Steps 1–2 only apply when the install is (or plausibly is) a Desktop
 * layout. Portable packages (`python_embeded`) and 绘世 packages
 * (`python/python.exe`) keep input/output/models inside the install itself,
 * so for them resolution goes straight to the local defaults — the Desktop
 * settings file is global and must never redirect another environment's
 * quick entries.
 *
 * When several candidates exist (normally shared + local), prefer the one
 * that actually holds user content, ignoring ComfyUI's placeholder files
 * (`put_*_here`, `_output_images_will_be_put_here`, `example.png`, desktop.ini).
 * This keeps "model" honest when the shared folder was only skeleton-created
 * while models still live under `ComfyUI/models`, and falls back to Desktop's
 * shared default when neither has content yet.
 *
 * Everything here is pure CommonJS with injectable fs/appDataDir so the
 * scanning rules are unit-testable without Electron.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const environment = require('./environment.cjs');

const DESKTOP_APP_DIR = 'Comfy Desktop';
const SHARED_DIR = 'ComfyUI-Shared';

const QUICK_KEYS = ['rootDir', 'customNodes', 'inputDir', 'outputDir', 'workflowDir', 'modelsDir'];
const SHARED_KEYS = {
    inputDir: 'input',
    outputDir: 'output',
    modelsDir: 'models'
};

function defaultAppDataDir(env = process.env) {
    if (env && env.APPDATA) return env.APPDATA;
    if (process.platform === 'win32') return path.join(os.homedir(), 'AppData', 'Roaming');
    return '';
}

function isDirectory(fsImpl, target) {
    try {
        return Boolean(target) && fsImpl.statSync(target).isDirectory();
    } catch (_error) {
        return false;
    }
}

function isFile(fsImpl, target) {
    try {
        return Boolean(target) && fsImpl.statSync(target).isFile();
    } catch (_error) {
        return false;
    }
}

/**
 * Whether a ComfyUI root may borrow the Desktop install's global shared-dir
 * configuration. Portable (`python_embeded`) and 绘世 (`python/python.exe`)
 * packages always keep input/output/models inside the install itself, and
 * `%APPDATA%/Comfy Desktop/settings.json` is a *global* file — letting it
 * redirect a portable package's quick entries would point them at another
 * install's folders. Unknown layouts stay permissive so a relocated or
 * partially-created Desktop install still resolves to its shared dirs.
 */
function usesDesktopSharedDirs(comfyRoot, fsImpl = fs) {
    const layout = environment.detectLayout(comfyRoot, fsImpl);
    return layout !== environment.LAYOUT.PORTABLE && layout !== environment.LAYOUT.HUISHI;
}

function normalizeKey(target) {
    const resolved = path.resolve(target);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isPlaceholderName(name) {
    const lower = String(name || '').toLowerCase();
    if (!lower) return true;
    if (lower === 'desktop.ini' || lower === 'thumbs.db' || lower === '.gitkeep') return true;
    if (lower === 'example.png' || lower === '_output_images_will_be_put_here') return true;
    return /^put_.*_here$/.test(lower);
}

function hasEntries(fsImpl, dir) {
    try {
        return fsImpl
            .readdirSync(dir, { withFileTypes: true })
            .some((entry) => !isPlaceholderName(entry.name));
    } catch (_error) {
        return false;
    }
}

/**
 * Shallow content probe: real files at the top level, or at least one
 * non-placeholder entry one level down (models store files inside category
 * folders). Empty placeholder trees such as Desktop's fresh skeleton or
 * `ComfyUI/output` return false.
 */
function hasUserContent(fsImpl, dir) {
    if (!isDirectory(fsImpl, dir)) return false;
    let entries;
    try {
        entries = fsImpl.readdirSync(dir, { withFileTypes: true });
    } catch (_error) {
        return false;
    }
    for (const entry of entries) {
        if (isPlaceholderName(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isFile() || entry.isSymbolicLink()) return true;
        if (entry.isDirectory() && hasEntries(fsImpl, full)) return true;
    }
    return false;
}

/** Read the fields of Comfy Desktop's settings we need; tolerate absence/corruption. */
function readDesktopSettings({ appDataDir = defaultAppDataDir(), fsImpl = fs } = {}) {
    const empty = { inputDir: '', outputDir: '', modelsDirs: [] };
    if (!appDataDir) return empty;
    const file = path.join(appDataDir, DESKTOP_APP_DIR, 'settings.json');
    let parsed;
    try {
        parsed = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
    } catch (_error) {
        return empty;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty;
    const text = (value) => (typeof value === 'string' ? value.trim() : '');
    const models = Array.isArray(parsed.modelsDirs)
        ? parsed.modelsDirs.map(text).filter(Boolean)
        : [text(parsed.modelsDir)].filter(Boolean);
    return {
        inputDir: text(parsed.inputDir),
        outputDir: text(parsed.outputDir),
        modelsDirs: models
    };
}

/** Shared roots implied by Desktop's recorded paths (supports relocated Shared folders). */
function desktopSharedRoots(settings, fsImpl) {
    const roots = [];
    const pushParent = (dir) => {
        if (!dir) return;
        const parent = path.dirname(path.resolve(dir));
        if (parent && isDirectory(fsImpl, parent)) roots.push(parent);
    };
    pushParent(settings.inputDir);
    pushParent(settings.outputDir);
    for (const modelDir of settings.modelsDirs) pushParent(modelDir);
    return roots;
}

/**
 * Filesystem candidates for a `ComfyUI-Shared` folder, nearest layout first:
 * Desktop install root is `<base>/ComfyUI-Installs/ComfyUI`, sharing
 * `<base>/ComfyUI-Shared` two levels up. Also allow sibling/child layouts.
 */
function sharedRootCandidates(comfyRoot, settings, fsImpl) {
    const root = path.resolve(comfyRoot);
    const candidates = [
        ...desktopSharedRoots(settings, fsImpl),
        path.resolve(root, '..', '..', SHARED_DIR),
        path.resolve(root, '..', SHARED_DIR),
        path.join(root, SHARED_DIR),
        path.join(root, 'ComfyUI', SHARED_DIR)
    ];
    const seen = new Set();
    const unique = [];
    for (const candidate of candidates) {
        const resolved = path.resolve(candidate);
        const key = normalizeKey(resolved);
        if (seen.has(key)) continue;
        seen.add(key);
        unique.push(resolved);
    }
    return unique;
}

function candidateList({ comfyRoot, key, sharedName, settings, fsImpl, useDesktopDirs = true }) {
    const list = [];
    if (sharedName) {
        if (useDesktopDirs) {
            const desktopPaths =
                key === 'modelsDir'
                    ? settings.modelsDirs
                    : [key === 'inputDir' ? settings.inputDir : settings.outputDir].filter(Boolean);
            for (const target of desktopPaths) list.push({ path: target, source: 'desktop-settings' });
            for (const sharedRoot of sharedRootCandidates(comfyRoot, settings, fsImpl)) {
                list.push({ path: path.join(sharedRoot, sharedName), source: 'shared' });
            }
        }
        list.push({ path: path.join(comfyRoot, 'ComfyUI', sharedName), source: 'local' });
    }
    const seen = new Set();
    const unique = [];
    for (const candidate of list) {
        if (!candidate.path) continue;
        const resolved = path.resolve(candidate.path);
        const norm = normalizeKey(resolved);
        if (seen.has(norm)) continue;
        seen.add(norm);
        unique.push({ ...candidate, path: resolved });
    }
    return unique;
}

/**
 * Pick among candidate paths: first with real user content, else first that
 * exists, else the first candidate (reported as missing).
 */
function pickCandidate(fsImpl, candidates) {
    for (const candidate of candidates) {
        if (hasUserContent(fsImpl, candidate.path)) return { ...candidate, exists: true };
    }
    for (const candidate of candidates) {
        if (isDirectory(fsImpl, candidate.path)) return { ...candidate, exists: true };
    }
    const fallback = candidates[candidates.length - 1] || candidates[0];
    return fallback ? { ...fallback, exists: false } : { path: '', source: 'local', exists: false };
}

/** Short subtitle for the quick-entry card. Shared dirs keep their parent name. */
function hintFor(target, comfyRoot) {
    const resolved = path.resolve(target);
    const root = path.resolve(comfyRoot);
    const rel = path.relative(root, resolved);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        return (
            rel
                .split(/[\\/]+/)
                .filter(Boolean)
                .pop() || path.basename(root)
        );
    }
    if (rel === '') return path.basename(root);
    const parent = path.basename(path.dirname(resolved));
    const leaf = path.basename(resolved);
    return parent ? `${parent}\\${leaf}` : leaf;
}

function resolveSharedDirectory({
    comfyRoot,
    key,
    appDataDir,
    fsImpl = fs,
    settings,
    sharedName,
    useDesktopDirs
}) {
    const desktop = useDesktopDirs ?? usesDesktopSharedDirs(comfyRoot, fsImpl);
    const desktopSettings = desktop
        ? settings || readDesktopSettings({ appDataDir, fsImpl })
        : { inputDir: '', outputDir: '', modelsDirs: [] };
    const name = sharedName || SHARED_KEYS[key];
    if (!name) throw new Error(`unknown shared directory key: ${key}`);
    const candidates = candidateList({
        comfyRoot,
        key,
        sharedName: name,
        settings: desktopSettings,
        fsImpl,
        useDesktopDirs: desktop
    });
    return pickCandidate(fsImpl, candidates);
}

/** Resolve all six quick-entry directories in dashboard order. */
function resolveQuickDirectories({ comfyRoot, appDataDir = defaultAppDataDir(), fsImpl = fs } = {}) {
    const root = path.resolve(comfyRoot || '.');
    const useDesktopDirs = usesDesktopSharedDirs(root, fsImpl);
    const settings = useDesktopDirs
        ? readDesktopSettings({ appDataDir, fsImpl })
        : { inputDir: '', outputDir: '', modelsDirs: [] };
    const fixed = (key) => {
        const rel =
            key === 'rootDir'
                ? ''
                : key === 'customNodes'
                  ? path.join('ComfyUI', 'custom_nodes')
                  : path.join('ComfyUI', 'user', 'default', 'workflows');
        const target = rel ? path.join(root, rel) : root;
        return {
            path: target,
            source: key === 'rootDir' ? 'root' : 'local',
            exists: isDirectory(fsImpl, target)
        };
    };
    return QUICK_KEYS.map((key) => {
        const resolved = SHARED_KEYS[key]
            ? resolveSharedDirectory({ comfyRoot: root, key, appDataDir, fsImpl, settings })
            : fixed(key);
        return {
            key,
            path: resolved.path,
            hint: hintFor(resolved.path, root),
            source: resolved.source,
            exists: resolved.exists
        };
    });
}

/**
 * Desktop's generated extra-model-paths yaml for this install, matched via
 * `installations.json` (`installPath` -> `id` -> `instance-model-paths/<id>.yaml`).
 */
function findDesktopModelConfig({ comfyRoot, appDataDir = defaultAppDataDir(), fsImpl = fs } = {}) {
    if (!appDataDir || !comfyRoot) return '';
    const base = path.join(appDataDir, DESKTOP_APP_DIR);
    let installations;
    try {
        installations = JSON.parse(fsImpl.readFileSync(path.join(base, 'installations.json'), 'utf8'));
    } catch (_error) {
        return '';
    }
    if (!Array.isArray(installations)) return '';
    const targetKey = normalizeKey(comfyRoot);
    let found = '';
    for (const entry of installations) {
        if (!entry || typeof entry !== 'object') continue;
        if (!entry.id || typeof entry.installPath !== 'string') continue;
        if (normalizeKey(entry.installPath) !== targetKey) continue;
        const config = path.join(base, 'instance-model-paths', `${entry.id}.yaml`);
        if (isFile(fsImpl, config)) found = config;
    }
    return found;
}

function flagPresent(args, flag) {
    return (args || []).some((arg) => arg === flag || String(arg).startsWith(`${flag}=`));
}

/**
 * Args to append for a Desktop launch so the engine uses the same shared dirs
 * as the quick entries. Explicit user flags always win.
 */
function buildSharedLaunchArgs({
    comfyRoot,
    isDesktopLayout,
    existingArgs = [],
    appDataDir = defaultAppDataDir(),
    fsImpl = fs
} = {}) {
    if (!isDesktopLayout || !comfyRoot) return [];
    const settings = readDesktopSettings({ appDataDir, fsImpl });
    const args = [];
    // Only ever called for a Desktop layout: keep the shared scan explicit so
    // launch args stay identical even if layout detection for the root is odd.
    const shared = { appDataDir, fsImpl, settings, useDesktopDirs: true };
    const input = resolveSharedDirectory({ comfyRoot, key: 'inputDir', ...shared });
    if (input.exists && input.source !== 'local' && !flagPresent(existingArgs, '--input-directory')) {
        args.push('--input-directory', input.path);
    }
    const output = resolveSharedDirectory({ comfyRoot, key: 'outputDir', ...shared });
    if (output.exists && output.source !== 'local' && !flagPresent(existingArgs, '--output-directory')) {
        args.push('--output-directory', output.path);
    }
    const modelConfig = findDesktopModelConfig({ comfyRoot, appDataDir, fsImpl });
    if (modelConfig && !flagPresent(existingArgs, '--extra-model-paths-config')) {
        args.push('--extra-model-paths-config', modelConfig);
    }
    return args;
}

module.exports = {
    DESKTOP_APP_DIR,
    SHARED_DIR,
    QUICK_KEYS,
    SHARED_KEYS,
    readDesktopSettings,
    usesDesktopSharedDirs,
    sharedRootCandidates,
    resolveSharedDirectory,
    resolveQuickDirectories,
    findDesktopModelConfig,
    buildSharedLaunchArgs,
    hasUserContent,
    hintFor
};

'use strict';

/**
 * External model library management.
 *
 * ComfyUI discovers extra model folders through a single
 * `ComfyUI/extra_model_paths.yaml`. Each top-level block describes one library:
 *
 *   my_library:
 *     base_path: D:/Models/
 *     checkpoints: checkpoints/      # relative to base_path
 *     loras: lora/                   # SD-WebUI alias auto-detected
 *
 * This module owns that file end-to-end (regenerated from the launcher's
 * `modelLibraries` setting), auto-detects the sub-folder layout — including the
 * Stable-Diffusion-WebUI naming many existing model collections use — and writes
 * forward-slash paths so the YAML is valid on every platform.
 */

const path = require('path');
const fs = require('fs');
const { isDir: isDirWith } = require('./shared-util.cjs');

const MANAGED_HEADER =
    '# Managed by WOSAI Launcher (extra model libraries).\n' +
    '# Edit the libraries in the launcher UI; manual edits to this file are\n' +
    '# overwritten whenever the libraries are applied.\n';

// Canonical ComfyUI model categories (folder keys ComfyUI understands).
const CATEGORIES = [
    'checkpoints',
    'vae',
    'vae_approx',
    'loras',
    'controlnet',
    'clip',
    'clip_vision',
    'text_encoders',
    'diffusion_models',
    'unet',
    'embeddings',
    'upscale_models',
    'gligen',
    'hypernetworks',
    'model_patches',
    'audio_encoders',
    'style_models',
    'onnx',
    'classifiers',
    'configs'
];

// SD-WebUI / popular-pack folder naming, mapped onto ComfyUI categories.
const ALIASES = {
    checkpoints: ['checkpoints', 'stable-diffusion', 'stable_diffusion', 'sd', 'sd1.5', 'sd_xl', 'diffusers'],
    vae: ['vae', 'vae-ft-mse-840000-ema-pruned'],
    loras: ['loras', 'lora', 'lycoris', 'locon', 'lora-models'],
    controlnet: ['controlnet', 'controlnets', 't2i_adapter', 't2i-adapters'],
    clip: ['clip', 'text_encoder', 'text_encoders'],
    clip_vision: ['clip_vision'],
    embeddings: ['embeddings', 'textual_inversion', 'ti', 'hypernetworks', 'hypernets'],
    upscale_models: [
        'ESRGAN',
        'RealESRGAN',
        'realesrgan',
        'SwinIR',
        'swinir',
        'upscale',
        'upscale_models',
        'upscale-models'
    ],
    unet: ['unet', 'diffusion_models', 'diffusers', 'gguf'],
    style_models: ['style_models', 'stylization', 'ip-adapter', 'ipadapter'],
    gligen: ['gligen'],
    vae_approx: ['vae_approx']
};

/** Directory check bound to this module's own fs, for the single call site below. */
function isDir(target) {
    return isDirWith(fs, target);
}

/** Case-insensitive lookup of a directory by candidate names inside `parent`. */
function findDir(parent, candidates) {
    let entries;
    try {
        entries = fs.readdirSync(parent, { withFileTypes: true });
    } catch (_error) {
        return '';
    }
    const dirs = entries
        .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
        .map((entry) => entry.name);
    const lowered = new Map(dirs.map((name) => [name.toLowerCase(), name]));
    for (const candidate of candidates) {
        const hit = lowered.get(String(candidate).toLowerCase());
        if (hit) return hit;
    }
    // Some packs nest everything under `models/`; probe one level deeper.
    if (lowered.get('models')) {
        const nested = path.join(parent, lowered.get('models'));
        try {
            const sub = fs
                .readdirSync(nested, { withFileTypes: true })
                .filter((e) => e.isDirectory())
                .map((e) => e.name);
            const subMap = new Map(sub.map((name) => [name.toLowerCase(), name]));
            for (const candidate of candidates) {
                const hit = subMap.get(String(candidate).toLowerCase());
                if (hit) return path.join('models', hit);
            }
        } catch (_error) {
            /* ignore */
        }
    }
    return '';
}

/**
 * Detect which model categories exist under `basePath`. Returns a mapping of
 * ComfyUI category -> path relative to basePath (with a trailing slash).
 */
function discover(basePath) {
    const mapping = {};
    if (!isDir(basePath)) return mapping;
    for (const category of CATEGORIES) {
        const candidates = [category, ...(ALIASES[category] || [])];
        const found = findDir(basePath, candidates);
        if (found) mapping[category] = `${found.replace(/\\/g, '/')}/`;
    }
    return mapping;
}

/** Turn an arbitrary library name into a safe YAML key. */
function sanitizeKey(name, fallbackId) {
    const base = String(name || '')
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, '');
    return base || `library_${fallbackId}`;
}

// Strip characters that must never appear inside a YAML path/value (newlines,
// control codes, Unicode line/paragraph separators) before serialising.
const YAML_FORBIDDEN_CHARS = /[\u0000-\u001F\u007F\u2028\u2029]/g;

function stripYamlControlChars(value) {
    return String(value).replace(YAML_FORBIDDEN_CHARS, '');
}

function needsQuote(value) {
    if (value === '') return true;
    if (/[:#&*!|>'"%@`]/.test(value) || /^[-?{[,\s]/.test(value) || /\s$/.test(value)) return true;
    // Quote YAML bool/null keywords and bare numbers so string paths are not coerced.
    if (/^(?:~|null|true|false|yes|no|on|off)$/i.test(value)) return true;
    if (/^-?\d+(?:\.\d+)?$/.test(value)) return true;
    return false;
}

function yamlValue(value) {
    const text = stripYamlControlChars(value);
    // JSON.stringify produces valid YAML 1.2 double-quoted scalars: quotes, backslashes
    // and any control characters are escaped on a single physical line.
    return needsQuote(text) ? JSON.stringify(text) : text;
}

/**
 * Build the full `extra_model_paths.yaml` text from the library list. Only
 * enabled libraries with a non-empty mapping are emitted.
 */
function buildYaml(libraries) {
    const lines = [MANAGED_HEADER];
    const used = new Set();
    for (const library of Array.isArray(libraries) ? libraries : []) {
        if (!library || !library.enabled) continue;
        const mapping = library.mapping || {};
        // Category keys are emitted RAW into the YAML as `  <key>: …`. A stored
        // mapping is renderer-supplied, so a key like "checkpoints\n  base_path: C:\x"
        // would inject new YAML nodes (and redirect ComfyUI's model roots). Emit only
        // the canonical ComfyUI categories — discover() never produces anything else.
        const categorySet = new Set(CATEGORIES);
        const categories = Object.keys(mapping).filter(
            (category) => mapping[category] && categorySet.has(category)
        );
        if (!categories.length) continue;
        let key = sanitizeKey(library.name, library.id || used.size + 1);
        // Guarantee uniqueness of the top-level block name.
        let suffix = 2;
        const original = key;
        while (used.has(key)) {
            key = `${original}_${suffix++}`;
        }
        used.add(key);

        lines.push(`${key}:`);
        const base = String(library.basePath || '')
            .replace(/\\/g, '/')
            .replace(/\/+$/, '');
        lines.push(`  base_path: ${yamlValue(base)}`);
        for (const category of categories) {
            lines.push(`  ${category}: ${yamlValue(mapping[category])}`);
        }
        lines.push('');
    }
    return lines.join('\n');
}

function yamlPath(comfySource) {
    return path.join(comfySource, 'extra_model_paths.yaml');
}

/**
 * Whether the file is absent, ours, or a foreign hand-authored file.
 * Used to refuse clobbering a user's own yaml without consent.
 */
function inspectExisting(comfySource) {
    const file = yamlPath(comfySource);
    if (!fs.existsSync(file)) return { exists: false, managed: true, file };
    let head = '';
    try {
        head = fs.readFileSync(file, 'utf8').slice(0, 200);
    } catch (_error) {
        head = '';
    }
    return { exists: true, managed: head.includes('WOSAI Launcher'), file };
}

function apply(comfySource, libraries, { force = false } = {}) {
    const file = yamlPath(comfySource);
    const state = inspectExisting(comfySource);
    if (state.exists && !state.managed && !force) {
        return {
            ok: false,
            code: 'FOREIGN_FILE',
            message: 'extra_model_paths.yaml 已由用户手动创建，是否覆盖？',
            file
        };
    }
    const text = buildYaml(libraries);
    try {
        const tmp = `${file}.tmp`;
        fs.writeFileSync(tmp, text, 'utf8');
        fs.renameSync(tmp, file);
        return { ok: true, file, text, libraries: (libraries || []).filter((l) => l.enabled).length };
    } catch (error) {
        return { ok: false, code: 'WRITE_FAILED', message: error.message, file };
    }
}

/** Read back the top-level block keys of the current file, for drift display. */
function currentBlocks(comfySource) {
    const state = inspectExisting(comfySource);
    if (!state.exists) return { exists: false, blocks: [], managed: true };
    let text = '';
    try {
        text = fs.readFileSync(state.file, 'utf8');
    } catch (_error) {
        text = '';
    }
    const blocks = [];
    for (const raw of text.split(/\r?\n/)) {
        const match = raw.match(/^([A-Za-z0-9_]+):\s*$/);
        if (match) blocks.push(match[1]);
    }
    return { exists: true, blocks, managed: state.managed };
}

module.exports = {
    CATEGORIES,
    ALIASES,
    discover,
    buildYaml,
    apply,
    inspectExisting,
    currentBlocks,
    yamlPath,
    MANAGED_HEADER
};

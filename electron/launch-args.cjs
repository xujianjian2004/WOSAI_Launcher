'use strict';
/**
 * Structured launch parameters (P1-4/5, the ST-Launcher inference-preset panel).
 *
 * A `launchPreset` object stored in settings maps to ComfyUI CLI flags here —
 * one pure module so the argv order, the "default = pass nothing" rule and the
 * env safety filter are unit-testable and shared by the launch path and the
 * settings preview. Free-form `customArgs` stays authoritative and is appended
 * AFTER the structured flags, so a hand-written override always wins.
 */

// Ordered as ComfyUI reads them; every value is the FULL flag text (a segment
// option stores exactly what it appends, e.g. '--preview-method taesd').
const ENUM_KEYS = ['vram', 'attn', 'prec', 'vae', 'alloc', 'previewMethod', 'cudaDevice', 'listen'];

// Boolean switches → flag text. `cors` carries its own argument.
const FLAG_KEYS = [
    ['fast', '--fast'],
    ['noSmartMemory', '--no-smart-memory'],
    ['deterministic', '--deterministic'],
    ['channelsLast', '--channels-last'],
    ['disableAllCustomNodes', '--disable-all-custom-nodes'],
    ['disableApiNodes', '--disable-api-nodes'],
    ['cors', '--enable-cors *']
];

// Env the launcher itself sets at spawn — a user pair may never clobber these.
const RESERVED_ENV = [
    'PYTHONIOENCODING',
    'PYTHONUTF8',
    'GIT_PYTHON_GIT_EXECUTABLE',
    'PATH',
    'SYSTEMROOT',
    'COMSPEC'
];

/** Structured preset → argv fragments ('' / false entries contribute nothing). */
function buildArgs(preset) {
    const p = preset || {};
    const args = [];
    for (const key of ENUM_KEYS) {
        const value = String(p[key] || '').trim();
        if (!value) continue;
        args.push(...value.split(/\s+/));
    }
    for (const [key, flag] of FLAG_KEYS) {
        if (p[key]) args.push(...flag.split(/\s+/));
    }
    return args;
}

/** 'KEY=VALUE,KEY2=VALUE2' → pairs; malformed entries are dropped silently. */
function parseEnvPairs(text) {
    return String(text || '')
        .split(/[,;\n]/)
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
            const eq = part.indexOf('=');
            if (eq <= 0) return null;
            const key = part.slice(0, eq).trim().toUpperCase();
            const value = part.slice(eq + 1).trim();
            if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) return null;
            return [key, value];
        })
        .filter(Boolean);
}

/**
 * Structured preset → spawn env additions. Offline mode is the launcher-side
 * half of the flag (ComfyUI has no --offline): the HF/transformers env pair
 * plus a disabled telemetry/update hint. User pairs come last but can never
 * override launcher-critical variables.
 */
function buildEnv(preset) {
    const p = preset || {};
    const env = {};
    if (p.offline) {
        env.HF_HUB_OFFLINE = '1';
        env.TRANSFORMERS_OFFLINE = '1';
    }
    for (const [key, value] of parseEnvPairs(p.env)) {
        if (RESERVED_ENV.includes(key)) continue;
        env[key] = value;
    }
    return env;
}

/** Final argv preview for the settings panel (spawn-time port is added later). */
function previewCommand(preset, customArgs) {
    const parts = ['python -s ComfyUI/main.py --windows-standalone-build', ...buildArgs(preset)];
    const custom = String(customArgs || '').trim();
    if (custom) parts.push(...custom.split(/\s+/));
    const env = buildEnv(preset);
    const envText = Object.entries(env)
        .map(([k, v]) => `${k}=${v}`)
        .join(' ');
    return { argv: parts.join(' '), env: envText };
}

module.exports = { buildArgs, buildEnv, parseEnvPairs, previewCommand, ENUM_KEYS, FLAG_KEYS, RESERVED_ENV };

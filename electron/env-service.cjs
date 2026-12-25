'use strict';

/**
 * Python environment inspection (P0 of the env/backup migration).
 *
 * Everything runs through the interpreter the launcher already resolved
 * (`environment.cjs`), never a `pip.exe` on PATH, so it always acts on the
 * environment the user is actually starting ComfyUI with.
 */

const { spawn } = require('child_process');
const { createLineDecoder } = require('./encoding.cjs');
const { netFetch } = require('./net-fetch.cjs');

function run(exe, args, timeoutMs = 120000) {
    return new Promise((resolve) => {
        if (!exe) {
            resolve({ code: -1, output: 'missing executable' });
            return;
        }
        const child = spawn(exe, args, {
            env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
            windowsHide: true,
            shell: false,
            stdio: ['ignore', 'pipe', 'pipe']
        });
        let output = '';
        let settled = false;
        const finish = (code, extra) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ code, output: ((output || '') + (extra || '')).trim() });
        };
        const timer = setTimeout(() => {
            child.kill();
            finish(-1, '\nPROCESS_TIMEOUT');
        }, timeoutMs);
        for (const stream of [child.stdout, child.stderr]) {
            const decoder = createLineDecoder();
            const append = (line) => {
                output = (output + line + '\n').slice(-262144);
            };
            stream.on('data', (data) => decoder.push(data).forEach(append));
            stream.on('end', () => decoder.flush().forEach(append));
        }
        child.on('error', (error) => finish(-1, `\n${error.message}`));
        child.on('close', (code) => finish(code));
    });
}

const VER_SEGMENT = /^\d/;
const PLATFORM_TAGS = new Set([
    'py2',
    'py3',
    'py2.py3',
    'none',
    'any',
    'abi3',
    'win_amd64',
    'win32',
    'amd64',
    'manylinux1',
    'manylinux2014'
]);

/** `cp313` / `pp39` are interpreter tags, never part of the version. */
const isPlatformTag = (tag) => PLATFORM_TAGS.has(tag) || /^(cp|pp)\d+$/i.test(tag);

/**
 * `pip freeze` prints `name @ file:///.../requests-2.33.1-py3-none-any.whl`
 * for URL installs, with no `==version`; recover the version from the file
 * name so the list never shows a blank cell.
 */
function versionFromUrl(url) {
    if (!url) return '';
    const path = String(url).split('#')[0].split('?')[0].replace(/\/+$/, '');
    let tail = path.split('/').pop() || '';
    if (!tail) return '';
    for (const ext of ['.whl', '.tar.gz', '.tar.bz2', '.tar.xz', '.zip', '.tgz']) {
        if (tail.toLowerCase().endsWith(ext)) {
            tail = tail.slice(0, -ext.length);
            break;
        }
    }
    const parts = tail.split('-');
    for (let i = 0; i < parts.length; i += 1) {
        if (!VER_SEGMENT.test(parts[i])) continue;
        let version = parts[i];
        const next = parts[i + 1];
        if (next && !VER_SEGMENT.test(next) && !isPlatformTag(next) && /\d/.test(next)) {
            version += `+${next}`;
        }
        return version;
    }
    return '';
}

/** Parse `pip freeze` output into `{ name, version }` records. */
function parseFreeze(text) {
    const packages = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#') || line.startsWith('-r ')) continue;

        if (line.startsWith('-e ') || line.includes(' @ ') || line.includes('://')) {
            const body = line.startsWith('-e ') ? line.slice(3) : line;
            if (body.includes(' @ ')) {
                const [name, url] = body.split(' @ ');
                const cleanName = name.trim();
                if (cleanName)
                    packages.push({
                        name: cleanName,
                        version: versionFromUrl(url.trim()),
                        editable: line.startsWith('-e ')
                    });
            } else {
                // `-e git+https://...#egg=name` style: keep the tail so the row is not blank.
                const egg = body.match(/[#&]egg=([^&]+)/i);
                const name = egg
                    ? egg[1]
                    : body
                          .replace(/^git\+/, '')
                          .split('/')
                          .pop();
                if (name) packages.push({ name: decodeURIComponent(name), version: '', editable: true });
            }
            continue;
        }

        const marker = line.indexOf('==');
        if (marker > 0) {
            const name = line.slice(0, marker).trim();
            const version = line
                .slice(marker + 2)
                .split(';')[0]
                .trim();
            if (name) packages.push({ name, version });
        } else {
            const name = line.split(';')[0].trim();
            if (name) packages.push({ name, version: '' });
        }
    }
    return packages.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

/**
 * Prepare `pip freeze` output for an exported requirements list.
 *
 * Locally installed wheels are printed as `pkg @ file:///D:/...whl#sha256=...`.
 * Those machine-local paths are unreadable and useless on another machine, so
 * collapse them to the bare package name while leaving index pins and remote
 * direct references untouched.
 */
function exportRequirements(text) {
    const lines = String(text || '')
        .split(/\r?\n/)
        .map((line) => {
            const trimmed = line.trim();
            // Direct references can carry an environment marker after the URL.
            const direct = trimmed.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)\s+@\s+file:\/\/\S+(?:\s+;.*)?$/i);
            if (direct) return direct[1];
            // Editable local installs are just as machine-local; keep only the egg name.
            const editable = trimmed.match(/^-e\s+file:\/\/\S*#egg=([A-Za-z0-9][A-Za-z0-9._-]*)/i);
            return editable ? editable[1] : line;
        });
    return lines.join('\n').replace(/\n+$/, '');
}

async function pythonVersion(pythonExe) {
    const result = await run(pythonExe, ['-W', 'ignore', '--version'], 20000);
    const line = (result.output || '').split(/\r?\n/).find(Boolean) || '';
    const match = line.match(/(\d+\.\d+\.\d+\S*)/);
    return match ? match[1] : line.trim();
}

async function collectPackages({ pythonExe }) {
    if (!pythonExe) return { ok: false, code: 'MISSING_PYTHON', packages: [] };

    const [version, freeze] = await Promise.all([
        pythonVersion(pythonExe),
        run(pythonExe, ['-m', 'pip', 'freeze'], 180000)
    ]);

    if (freeze.code !== 0) {
        return {
            ok: false,
            code: 'FREEZE_FAILED',
            python: pythonExe,
            pythonVersion: version,
            message:
                (freeze.output || '').split(/\r?\n/).filter(Boolean).slice(-3).join(' ') ||
                'pip freeze failed',
            packages: []
        };
    }

    const packages = parseFreeze(freeze.output);
    return { ok: true, python: pythonExe, pythonVersion: version, packages };
}

/** HEAD each index and report the round-trip in milliseconds (null = failed). */
async function mirrorLatency(urls) {
    const list = (Array.isArray(urls) ? urls : []).filter(
        (url) => typeof url === 'string' && /^https?:\/\//i.test(url)
    );
    const results = {};
    await Promise.all(
        list.map(async (url) => {
            const started = Date.now();
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 6000);
            try {
                // Mirror URLs are user-configured: a private registry on the LAN is a
                // legitimate target, so the SSRF posture is relaxed here (protocol and
                // shape are still validated by the caller and the regex filter above).
                const response = await netFetch(url, {
                    method: 'HEAD',
                    signal: controller.signal,
                    allowInternal: true
                });
                results[url] = response.ok || response.status < 400 ? Date.now() - started : null;
            } catch (_error) {
                results[url] = null;
            } finally {
                clearTimeout(timer);
            }
        })
    );
    return results;
}

// ── P1: pip operations with streaming output ────────────────────────────────

const SPEC_PATTERN = /^[A-Za-z0-9._\-\[\]=<>!~+,]{1,160}$/;
const NAME_PATTERN = /^[A-Za-z0-9._-]{1,120}$/;

/** `numpy`, `numpy==2.1.0`, `torch>=2.6,<3` are fine; anything with spaces or shell syntax is not. */
function validateSpec(spec) {
    const value = String(spec || '').trim();
    if (!SPEC_PATTERN.test(value)) return '';
    return value;
}

function validateName(name) {
    const value = String(name || '').trim();
    return NAME_PATTERN.test(value) ? value : '';
}

/** `https://mirrors.aliyun.com/pypi/simple/` → `-i <url>` arguments (validated, https only). */
function indexArgs(mirrorUrl) {
    const url = String(mirrorUrl || '').trim();
    return /^https:\/\/[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]+$/i.test(url) ? ['-i', url] : [];
}

/**
 * Run a pip command and stream stdout/stderr line by line. The caller owns
 * cancellation: it receives the child through `onSpawn` and may kill the tree.
 */
function runStreaming(exe, args, { onLine = () => {}, onSpawn, timeoutMs = 1800000 } = {}) {
    return new Promise((resolve) => {
        if (!exe) {
            resolve({ code: -1, timedOut: false, output: 'missing executable' });
            return;
        }
        const child = spawn(exe, args, {
            env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
            windowsHide: true,
            shell: false,
            stdio: ['ignore', 'pipe', 'pipe']
        });
        onSpawn?.(child);

        let output = '';
        let settled = false;
        let timedOut = false;
        const finish = (code, extra) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ code, timedOut, output: ((output || '') + (extra || '')).slice(-262144) });
        };
        const timer = setTimeout(() => {
            timedOut = true;
            child.kill();
            finish(-1, '\n[timeout]');
        }, timeoutMs);

        for (const stream of [child.stdout, child.stderr]) {
            const decoder = createLineDecoder();
            const emit = (line) => {
                output += line + '\n';
                try {
                    onLine(line);
                } catch (_error) {
                    /* a broken listener must not stop pip */
                }
            };
            stream.on('data', (data) => decoder.push(data).forEach(emit));
            stream.on('end', () => decoder.flush().forEach(emit));
        }
        child.on('error', (error) => {
            onLine(String(error.message || error));
            finish(-1);
        });
        child.on('close', (code) => finish(typeof code === 'number' ? code : -1));
    });
}

/** Arguments for `spawn(pythonExe, pipArgs(...))` — the interpreter is not included. */
function pipArgs(action, extra = [], mirrorUrl = '') {
    return ['-m', 'pip', action, '--disable-pip-version-check', ...extra, ...indexArgs(mirrorUrl)];
}

const OFFICIAL_PYPI_INDEX = 'https://pypi.org/simple';

// Domestic mirrors sync lazily: a package version published minutes ago may be
// absent from the mirror while pip's error says "no matching distribution"
// (MieMie's 2026-11-18 controlled experiment — the mirror back-fetches the
// origin within ~a minute of a request). Only that exact signature qualifies
// for an origin retry; lock failures, build failures and timeouts must never
// be re-run against a different index.
const PIP_MISSING_RE =
    /No matching distribution found for|Could not find a version that satisfies the requirement/i;

/** True when a mirror-based pip run failed with a "package/version missing" signature. */
function needsOfficialFallback(output, mirrorUrl) {
    const mirror = String(mirrorUrl || '').trim();
    if (!mirror) return false;
    if (/pypi\.org/i.test(mirror)) return false;
    return PIP_MISSING_RE.test(String(output || ''));
}

/** Parse `pip check` output: each line is `pkg ver has requirement ..., but you have ...`. */
function parseCheck(output) {
    return String(output || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !/^no broken requirements found/i.test(line));
}

/** Newest-first list of versions published on the configured index. */
async function queryVersions({ pythonExe, name, mirrorUrl, timeoutMs = 20000 }) {
    const packageName = validateName(name);
    if (!packageName) return { ok: false, code: 'INVALID_NAME', versions: [] };

    // Fast path: parse the simple index page (≈0.3–1s) instead of spawning pip.
    const base = String(mirrorUrl || '').replace(/\/+$/, '');
    if (base) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        try {
            const response = await netFetch(`${base}/${packageName.toLowerCase()}/`, {
                signal: controller.signal,
                // user-configured mirror; LAN registries are legitimate (see mirrorLatency)
                allowInternal: true,
                headers: { 'User-Agent': 'WOSAI-Launcher' }
            });
            if (response.ok) {
                const html = await response.text();
                const versions = new Set();
                const pattern = /<a[^>]*>([^<]+)<\/a>/gi;
                let match;
                while ((match = pattern.exec(html)) !== null) {
                    const anchor = match[1].trim();
                    if (!anchor.toLowerCase().startsWith(`${packageName.toLowerCase()}-`)) continue;
                    let tail = anchor.slice(packageName.length + 1);
                    for (const ext of ['.whl', '.tar.gz', '.tar.bz2', '.tar.xz', '.zip', '.tgz']) {
                        if (tail.toLowerCase().endsWith(ext)) {
                            tail = tail.slice(0, -ext.length);
                            break;
                        }
                    }
                    const version = tail.split('-')[0];
                    if (/^\d/.test(version)) versions.add(version);
                }
                if (versions.size) {
                    return { ok: true, versions: sortVersions([...versions]), source: 'index' };
                }
            }
        } catch (_error) {
            // fall through to pip
        } finally {
            clearTimeout(timer);
        }
    }

    // Slow fallback: `pip index versions` (≈3s).
    const result = await run(pythonExe, pipArgs('index', ['versions', packageName], mirrorUrl), timeoutMs);
    const match = result.output.match(/Available versions:\s*(.+)/i);
    if (!match) return { ok: true, versions: [], source: 'pip' };
    return {
        ok: true,
        versions: sortVersions(
            match[1]
                .split(',')
                .map((v) => v.trim())
                .filter(Boolean)
        ),
        source: 'pip'
    };
}

/** PEP 440-ish ordering, newest first (numeric segments compare as numbers). */
function sortVersions(versions) {
    const key = (value) =>
        String(value)
            .split(/[.\-+_]/)
            .map((part) => (/^\d+$/.test(part) ? [0, Number(part), ''] : [1, 0, part]));
    return versions.slice().sort((a, b) => {
        const ka = key(a);
        const kb = key(b);
        for (let i = 0; i < Math.max(ka.length, kb.length); i += 1) {
            const pa = ka[i] || [0, 0, ''];
            const pb = kb[i] || [0, 0, ''];
            if (pa[0] !== pb[0]) return pa[0] - pb[0];
            if (pa[1] !== pb[1]) return pb[1] - pa[1];
            if (pa[2] !== pb[2]) return String(pb[2]).localeCompare(String(pa[2]));
        }
        return 0;
    });
}

module.exports = {
    collectPackages,
    mirrorLatency,
    parseFreeze,
    exportRequirements,
    versionFromUrl,
    pythonVersion,
    validateSpec,
    validateName,
    indexArgs,
    runStreaming,
    pipArgs,
    OFFICIAL_PYPI_INDEX,
    needsOfficialFallback,
    parseCheck,
    queryVersions,
    sortVersions
};

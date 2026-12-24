'use strict';

/**
 * ComfyUI process identity + pidfile tracking.
 *
 * Why this exists (the lesson every pack launcher learns the hard way):
 *  - A bare PID is never an identity. Before the launcher kills anything, or
 *    claims a running ComfyUI is "its own", the process' REAL command line must
 *    resolve to the pack's `ComfyUI/main.py` run by a python interpreter. A PID
 *    that was reused after a crash, or a browser holding the port, is never a
 *    kill target. (MieMie's V9 incident was exactly a broken identity gate.)
 *  - Windows 11 24H2 removed `wmic`. All process queries here go through
 *    PowerShell CIM (`Get-CimInstance Win32_Process`), which is its official
 *    successor and still present on every Win10/11.
 *  - A ComfyUI started by the launcher survives a launcher restart only as a
 *    loose process unless something tracks it. `comfyui.pid` (JSON) is that
 *    track; on boot the launcher re-adopts a still-listening instance instead
 *    of failing the launch with "port busy".
 */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const PIDFILE_NAME = 'comfyui.pid';
const COMFY_LOG_NAME = 'comfyui.log';

// ────────────────────────── pure helpers (unit-tested) ──────────────────────

/** `H:\ComfyUI\ComfyUI` and `H:/ComfyUI/ComfyUI/` both normalize the same. */
function normalizeDir(p) {
    return String(p || '')
        .replace(/[\\/]+/g, '/')
        .replace(/\/+$/, '')
        .toLowerCase();
}

/** First token of a command line, unquoting a leading quoted path. */
function firstToken(cmdline) {
    const s = String(cmdline || '').trim();
    if (s.startsWith('"')) {
        const end = s.indexOf('"', 1);
        return end > 0 ? s.slice(1, end) : s.slice(1);
    }
    const m = s.match(/^(\S+)/);
    return m ? m[1] : s;
}

/** python.exe / pythonw.exe / python3.exe / python313.exe / bare `python`. */
function isPythonExe(exePath) {
    const base = path
        .basename(String(exePath || ''))
        .toLowerCase()
        .replace(/\.exe$/, '');
    return /^pythonw?(\d*(?:_\d+)?(\.\d+)*)?$/.test(base);
}

/** CIM `Name` column form of the same check (name already stripped of path). */
function isPythonName(name) {
    return isPythonExe(String(name || ''));
}

/**
 * Does this command line describe THE ComfyUI server of `comfyDir`?
 * Requires: it runs `main.py` AND some token of the line references the pack
 * directory (as given path or slash-flipped), so two installed packs never
 * shadow each other. `comfyDir` empty degrades to the main.py test only —
 * callers that know their root must pass it.
 */
function isComfyCommandline(commandline, comfyDir) {
    const raw = String(commandline || '');
    if (!raw.trim()) return false;
    const hay = raw.toLowerCase();
    if (!/main\.py/.test(hay)) return false;
    if (!comfyDir) return true;
    const dir = normalizeDir(comfyDir);
    const native = dir.replace(/\//g, '\\');
    // The pack directory must appear as a WHOLE path segment, never merely as a
    // prefix of a sibling pack's name — otherwise D:\ComfyUI would also match
    // D:\ComfyUI2\ComfyUI\main.py and "stop this pack" would kill the other one.
    // Accept the match only when followed by a separator, quote, whitespace, or end.
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const boundary = '(?=$|[\\s"\'/\\\\])';
    const re = new RegExp(esc(dir) + boundary + '|' + esc(native) + boundary);
    return re.test(hay);
}

/**
 * Parse CIM rows fed as "pid<TAB>name<TAB>commandline" (one per line).
 * Pure so tests feed captured output. Rows without a command line (protected
 * processes) and the excluded PIDs (launcher itself, current process) are cut.
 */
function parseProcessRows(text, { excludePids = [], comfyDir = '' } = {}) {
    const out = [];
    const cut = new Set(excludePids.map(Number));
    for (const line of String(text || '').split('\n')) {
        const cols = line.split('\t');
        if (cols.length < 3) continue;
        const pid = Number(cols[0]);
        const name = cols[1];
        const commandline = cols.slice(2).join('\t');
        if (!Number.isInteger(pid) || pid <= 0 || cut.has(pid)) continue;
        if (!isPythonName(name)) continue;
        if (!isComfyCommandline(commandline, comfyDir)) continue;
        out.push({ pid, name, commandline });
    }
    return out;
}

/** pidfile shape: { pid, port, startedAt, envId, logPath, launcherPid }. */
function buildPidfile({
    pid,
    port,
    envId = '',
    logPath = '',
    startedAt = new Date().toISOString(),
    launcherPid = process.pid
}) {
    return {
        pid: Number(pid) || 0,
        port: Number(port) || 0,
        startedAt: String(startedAt),
        envId: String(envId || ''),
        logPath: String(logPath || ''),
        launcherPid: Number(launcherPid) || 0
    };
}

/** Returns the validated record or null (garbage/legacy/half-written files). */
function parsePidfile(text) {
    if (!text) return null;
    let obj;
    try {
        obj = JSON.parse(text);
    } catch (_e) {
        return null;
    }
    if (!obj || typeof obj !== 'object') return null;
    const pid = Number(obj.pid);
    const port = Number(obj.port);
    if (!Number.isInteger(pid) || pid <= 0) return null;
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return {
        pid,
        port,
        startedAt: String(obj.startedAt || ''),
        envId: String(obj.envId || ''),
        logPath: String(obj.logPath || '')
    };
}

/**
 * Decide adoption from already-gathered facts. Pure so the precedence rules
 * (identity beats pidfile, non-listening is NOT adoption) are testable.
 * `candidates` = rows already identity-filtered; `pidfile` = parsed record.
 */
function decideAdoption({
    pidfile,
    pidfileAlive,
    pidfileCommandline,
    comfyDir,
    portOwnerPids,
    candidates = []
}) {
    const identityOk = pidfileAlive && isComfyCommandline(pidfileCommandline, comfyDir);
    if (pidfile && identityOk) {
        const owners = Array.isArray(portOwnerPids) ? portOwnerPids : [];
        if (owners.length === 0 || owners.includes(pidfile.pid)) {
            // Either our PID listens on the recorded port, or nothing listens yet
            // (server still booting). The pidfile port is the best-known truth.
            return { pid: pidfile.pid, port: pidfile.port, via: 'pidfile', logPath: pidfile.logPath };
        }
        // Port held by OTHER pids while our recorded process lives — the classic
        // uv/venv layout: Scripts\python.exe is a stub and the real interpreter
        // (the listener) is its child. If every owner that shares the port is an
        // identity-verified ComfyUI of THIS pack, adopt the actual listener.
        const ownerHit = candidates.find((c) => owners.includes(c.pid));
        if (ownerHit) {
            return {
                pid: ownerHit.pid,
                port: pidfile.port,
                via: 'pidfile',
                logPath: pidfile.logPath,
                stubPid: pidfile.pid
            };
        }
        // Genuinely foreign owner — refuse.
        return null;
    }
    if (candidates && candidates.length && Array.isArray(portOwnerPids) && portOwnerPids.length) {
        const hit = candidates.find((c) => portOwnerPids.includes(c.pid));
        if (hit) return { pid: hit.pid, port: hit.port || 0, via: 'port-scan', logPath: '' };
    }
    return null;
}

// ─────────────────────────── effectful helpers ──────────────────────────────

function pidAlive(pid) {
    const value = Number(pid);
    if (!Number.isInteger(value) || value <= 0) return false;
    try {
        process.kill(value, 0);
        return true;
    } catch (error) {
        return error && error.code === 'EPERM'; // exists but not ours to signal
    }
}

const runCapture = (cmd, args, timeoutMs = 8000) =>
    new Promise((resolve) => {
        execFile(
            cmd,
            args,
            { windowsHide: true, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 },
            (error, stdout) => resolve(error && !stdout ? '' : String(stdout || ''))
        );
    });

/**
 * "pid\tname\tcommandline" rows for python* processes. CIM is the Win11-24H2
 * safe query (wmic is gone); the PID filter splices nothing user-controlled.
 */
async function listPythonProcesses() {
    if (process.platform === 'win32') {
        const script =
            'Get-CimInstance Win32_Process -Filter "Name LIKE \'python%\'" | ' +
            'ForEach-Object { "$($_.ProcessId)`t$($_.Name)`t$($_.CommandLine)" }';
        return runCapture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], 12000);
    }
    return runCapture('ps', ['-ax', '-o', 'pid=,comm=,args='], 8000);
}

/** Command line of one PID, '' when unknown/inaccessible. */
async function queryCommandline(pid) {
    const value = Number(pid);
    if (!Number.isInteger(value) || value <= 0) return '';
    if (process.platform === 'win32') {
        const script =
            `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${value}"; ` +
            'if ($p) { $p.CommandLine }';
        return (
            await runCapture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], 8000)
        ).trim();
    }
    return (await runCapture('ps', ['-p', String(value), '-o', 'args='], 5000)).trim();
}

function pidfilePath(launcherDir) {
    return path.join(launcherDir, '.launcher', PIDFILE_NAME);
}

function readPidfile(file) {
    try {
        return parsePidfile(fs.readFileSync(file, 'utf8'));
    } catch (_e) {
        return null;
    }
}

/** Sync, alive-checked view of the pidfile — the headless CLI's cheap truth. */
function peekPidfile(file) {
    const parsed = readPidfile(file);
    if (!parsed || !pidAlive(parsed.pid)) return null;
    return parsed;
}

function writePidfile(file, record) {
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = `${file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(buildPidfile(record), null, 2));
        fs.renameSync(tmp, file);
        return true;
    } catch (_e) {
        return false;
    }
}

/** Delete only when the file still describes OUR process (never a rival's). */
function clearPidfile(file, forPid) {
    try {
        const parsed = parsePidfile(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
        if (!parsed) return false;
        if (forPid && parsed.pid !== Number(forPid)) return false;
        fs.rmSync(file, { force: true });
        return true;
    } catch (_e) {
        return false;
    }
}

/**
 * Find a ComfyUI the launcher should treat as running (adoptable).
 * Checks the pidfile first (exact port recorded at launch), then falls back
 * to identity-matched owners of the preferred port span. Returns
 * { pid, port, via } or null. `listOwners` is injected (port-service) so the
 * scan stays one shared netstat implementation.
 */
async function discoverRunning({
    comfyDir,
    launcherDir,
    preferredPort,
    span = 0,
    listOwners,
    selfPids = []
}) {
    const file = pidfilePath(launcherDir);
    const pidfile = readPidfile(file);
    const rows = parseProcessRows(await listPythonProcesses(), {
        excludePids: [...selfPids, process.pid],
        comfyDir
    });
    if (pidfile && pidAlive(pidfile.pid)) {
        const commandline = await queryCommandline(pidfile.pid);
        let owners = [];
        try {
            owners = (await listOwners(pidfile.port)).map((o) => o.pid);
        } catch (_e) {
            owners = [];
        }
        const decision = decideAdoption({
            pidfile,
            pidfileAlive: true,
            pidfileCommandline: commandline,
            comfyDir,
            portOwnerPids: owners,
            candidates: rows
        });
        if (decision) return { ...decision, pidfile };
    } else if (pidfile) {
        // Dead PID recorded — the file is stale junk; clean it so UI never trusts it.
        clearPidfile(file);
    }
    if (!rows.length) return null;
    const base = Number(preferredPort) || 8188;
    for (let port = base; port <= base + span; port += 1) {
        let owners = [];
        try {
            owners = (await listOwners(port)).map((o) => o.pid);
        } catch (_e) {
            continue;
        }
        if (!owners.length) continue;
        const hit = rows.find((r) => owners.includes(r.pid));
        if (hit) return { pid: hit.pid, port, via: 'port-scan' };
    }
    return null;
}

/**
 * Kill every ComfyUI straggler of THIS pack except the one already targeted.
 * Replaces the old `wmic process where commandline like '%dir%' delete`
 * (dead on 24H2, quote-breakable) and the WINDOWTITLE filter (matches nothing
 * for a detached python). Each victim passes the identity gate individually.
 */
async function killStragglers({ comfyDir, keepPid = 0, selfPids = [] }) {
    const rows = parseProcessRows(await listPythonProcesses(), {
        excludePids: [...selfPids, process.pid, Number(keepPid) || -1].filter((p) => p > 0),
        comfyDir
    });
    const killed = [];
    for (const row of rows) {
        if (process.platform === 'win32') {
            await runCapture('taskkill', ['/pid', String(row.pid), '/f'], 8000);
        } else {
            try {
                process.kill(row.pid, 'SIGKILL');
            } catch (_e) {
                /* already gone */
            }
        }
        killed.push(row.pid);
    }
    return killed;
}

/** True when `pid` currently IS this pack's ComfyUI (identity, not belief). */
async function verifyComfyPid(pid, comfyDir) {
    const commandline = await queryCommandline(pid);
    return isComfyCommandline(commandline, comfyDir);
}

module.exports = {
    PIDFILE_NAME,
    COMFY_LOG_NAME,
    normalizeDir,
    firstToken,
    isPythonName,
    isPythonExe,
    isComfyCommandline,
    parseProcessRows,
    buildPidfile,
    parsePidfile,
    decideAdoption,
    pidAlive,
    pidfilePath,
    readPidfile,
    peekPidfile,
    writePidfile,
    clearPidfile,
    listPythonProcesses,
    queryCommandline,
    discoverRunning,
    killStragglers,
    verifyComfyPid
};

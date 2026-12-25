'use strict';

/**
 * Port governance for the ComfyUI server port (Astral-style launch diagnostics).
 *
 * Two long-standing papercuts this closes:
 *  - A second ComfyUI (or anything else) already holding 8188 made the launch
 *    fail deep inside Python with a bare "address already in use". Now the
 *    launcher probes the port BEFORE spawning and steps upward through a small
 *    span, and if the whole span is taken it says so with the owner names.
 *  - "Who owns my port?" needed a terminal. listOwners() answers with PID +
 *    process name straight from netstat/tasklist, and killOwner() ends it.
 *
 * Everything string-parsing is a pure function so the unit tests can feed
 * captured netstat/tasklist output instead of shelling out.
 */

const net = require('net');
const { execFile } = require('child_process');

const DEFAULT_PORT = 8188;
const PORT_SPAN = 5; // preferred .. preferred+SPAN (6 candidates)
const PROBE_TIMEOUT_MS = 300; // a localhost connect either answers or does not

/** `--port 8188` / `--port=8188` in the user's custom args, else 8188. */
function resolvePort(customArgs) {
    const match = String(customArgs || '').match(/--port(?:[=\s]+)(\d{2,5})/);
    if (!match) return DEFAULT_PORT;
    const port = Number(match[1]);
    // A value outside 1024–65535 makes ComfyUI's own bind fail; fall back to the
    // default instead of propagating a broken port through findFreePort/applyPort.
    return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_PORT;
}

/**
 * Force the final port into an argument list: strip any existing `--port X`
 * pair (flag + value form and `=` form) and append the canonical pair last, so
 * a stepped port always wins over a stale custom arg.
 */
function applyPort(args, port) {
    const out = [];
    const list = Array.isArray(args)
        ? args
        : String(args || '')
              .split(/\s+/)
              .filter(Boolean);
    for (let i = 0; i < list.length; i += 1) {
        const token = String(list[i]);
        if (token === '--port') {
            i += 1;
            continue;
        }
        if (token.startsWith('--port=')) continue;
        out.push(token);
    }
    out.push('--port', String(port));
    return out;
}

/** LISTENING lines of `netstat -ano -p tcp` for one port → unique PIDs. */
function parseNetstatPids(stdout, port) {
    const pids = new Set();
    for (const line of String(stdout || '').split('\n')) {
        if (!/LISTENING/i.test(line)) continue;
        // proto local foreign state pid  — the local column carries the port
        const cols = line.trim().split(/\s+/);
        if (cols.length < 5) continue;
        const local = cols[1] || '';
        const tail = local.slice(local.lastIndexOf(':') + 1);
        if (tail !== String(port)) continue;
        const pid = Number(cols[cols.length - 1]);
        if (pid > 0) pids.add(pid);
    }
    return [...pids];
}

/** `tasklist /fo csv /nh` rows → { pid: 'name.exe' }. */
function parseTasklistCsv(stdout) {
    const map = {};
    for (const line of String(stdout || '').split('\n')) {
        const m = line.match(/^"([^"]+)","(\d+)",/);
        if (m) map[m[2]] = m[1];
    }
    return map;
}

const execOut = (cmd, args) =>
    new Promise((resolve, reject) => {
        execFile(cmd, args, { windowsHide: true, encoding: 'utf8' }, (error, stdout) => {
            if (error && !stdout) reject(error);
            else resolve(stdout || '');
        });
    });

/** One-shot localhost connect probe: connected ⇒ something is listening. */
function portInUse(port, host = '127.0.0.1') {
    return new Promise((resolve) => {
        const socket = new net.Socket();
        const done = (value) => {
            socket.destroy();
            resolve(value);
        };
        socket.setTimeout(PROBE_TIMEOUT_MS);
        socket.once('connect', () => done(true));
        socket.once('timeout', () => done(true)); // a filtered listener still counts as busy
        socket.once('error', () => done(false));
        socket.connect(port, host);
    });
}

/** PIDs + process names currently LISTENing on the port. */
async function listOwners(port) {
    const netstat = await execOut('netstat', ['-ano', '-p', 'tcp']);
    const pids = parseNetstatPids(netstat, port);
    if (!pids.length) return [];
    const tasklist = await execOut('tasklist', ['/fo', 'csv', '/nh']);
    const names = parseTasklistCsv(tasklist);
    return pids.map((pid) => ({ pid, name: names[String(pid)] || 'unknown' }));
}

/**
 * preferred .. preferred+PORT_SPAN, first free wins. `busy` records each taken
 * candidate with its owners so the UI can explain WHY it moved.
 */
async function findFreePort(preferred = DEFAULT_PORT, span = PORT_SPAN) {
    const busy = [];
    // --port may legitimately be near 65535; probing past it would throw
    // ERR_SOCKET_BAD_PORT instead of reporting the span as exhausted.
    const last = Math.min(65535, preferred + span);
    for (let port = preferred; port <= last; port += 1) {
        if (!(await portInUse(port))) return { port, busy, preferred };
        busy.push({ port, owners: await listOwners(port).catch(() => []) });
    }
    return { port: 0, busy, preferred };
}

/** End one process by PID (the UI confirms first; this never picks a target itself). */
async function killOwner(pid) {
    const value = Number(pid);
    if (!Number.isInteger(value) || value <= 0 || value === process.pid) {
        return { ok: false, message: `无效 PID：${pid}` };
    }
    try {
        await execOut('taskkill', ['/pid', String(value), '/f']);
        return { ok: true, message: `已结束进程 ${value}` };
    } catch (error) {
        return { ok: false, message: `结束进程 ${value} 失败：${error.message}` };
    }
}

module.exports = {
    DEFAULT_PORT,
    PORT_SPAN,
    resolvePort,
    applyPort,
    parseNetstatPids,
    parseTasklistCsv,
    portInUse,
    listOwners,
    findFreePort,
    killOwner
};

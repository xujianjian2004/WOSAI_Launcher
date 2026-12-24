'use strict';

/**
 * Backup / restore / migrate of the Python environment (phase P2).
 *
 * The unit of work is the environment root, not `python.exe`'s folder: a venv
 * keeps its packages in `<venv>/Lib`, so backing up `.venv/Scripts` alone would
 * produce a useless copy (the source tool did exactly that).
 *
 * Copies run through robocopy (/MT:16) because Node's fs.cp is several times
 * slower on the tens of thousands of small files a venv contains.
 */

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { spawn, execFile } = require('child_process');
const { createLineDecoder } = require('./encoding.cjs');

/**
 * `<venv>/Scripts/python.exe` → `<venv>`; `python_embeded/python.exe` → itself.
 */
function resolveEnvRoot(pythonExe) {
    if (!pythonExe) return '';
    const dir = path.dirname(pythonExe);
    if (path.basename(dir).toLowerCase() === 'scripts') {
        const parent = path.dirname(dir);
        try {
            if (
                fs.existsSync(path.join(parent, 'pyvenv.cfg')) ||
                fs.existsSync(path.join(parent, 'Lib', 'site-packages'))
            ) {
                return parent;
            }
        } catch (_error) {
            /* fall through */
        }
    }
    return dir;
}

function isEnvRoot(dir) {
    try {
        return (
            fs.existsSync(path.join(dir, 'pyvenv.cfg')) ||
            fs.existsSync(path.join(dir, 'Scripts', 'python.exe')) ||
            fs.existsSync(path.join(dir, 'python.exe')) ||
            fs.existsSync(path.join(dir, 'Lib', 'site-packages'))
        );
    } catch (_error) {
        return false;
    }
}

async function isEmptyDir(dir) {
    try {
        const entries = await fsp.readdir(dir);
        return entries.length === 0;
    } catch (_error) {
        return true; // missing directory counts as empty (it will be created)
    }
}

/** Walk a tree counting files and bytes; yields to the event loop every 2 000 entries. */
async function dirStats(root, { onTick } = {}) {
    const stats = { bytes: 0, files: 0 };
    if (!root) return stats;
    const stack = [root];
    let seen = 0;
    while (stack.length) {
        const current = stack.pop();
        let entries;
        try {
            entries = await fsp.readdir(current, { withFileTypes: true });
        } catch (_error) {
            continue;
        }
        for (const entry of entries) {
            const full = path.join(current, entry.name);
            seen += 1;
            if (entry.isDirectory()) {
                stack.push(full);
            } else if (entry.isFile()) {
                try {
                    const info = await fsp.stat(full);
                    stats.bytes += info.size;
                    stats.files += 1;
                } catch (_error) {
                    /* locked or vanished file: skip it */
                }
            }
            if (onTick && seen % 2000 === 0) {
                onTick({ ...stats });
                await new Promise((resolve) => setImmediate(resolve));
            }
        }
    }
    if (onTick) onTick({ ...stats });
    return stats;
}

async function freeSpace(dirPath) {
    try {
        const stats = await fsp.statfs(dirPath);
        return Number(stats.bsize) * Number(stats.bavail);
    } catch (_error) {
        return 0;
    }
}

/**
 * robocopy prints one tab-separated line per copied file
 * (`<localized status> <TAB> <bytes> <TAB> <path>`), which is all the progress
 * signal we get. /NJH /NJS strip the banner and summary.
 */
function parseRobocopyLine(line) {
    if (/^\s*ERROR\s+\d+/i.test(line)) return { error: line.trim() };
    const match = line.match(/\t+\s*(\d+)\t+(.+)$/);
    if (match) return { bytes: Number(match[1]), file: match[2].trim() };
    return null;
}

function killTree(child) {
    if (!child || !child.pid) return;
    if (process.platform === 'win32') {
        execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    } else {
        child.kill('SIGKILL');
    }
}

/**
 * Copy `source` into `target`. Resolves with the robocopy exit code (0–7 = ok).
 * `onFile(copied, bytes)` fires per copied file so the UI can show a percentage.
 */
function runRobocopy({
    source,
    target,
    totalFiles = 0,
    onFile,
    onLine = () => {},
    onSpawn,
    timeoutMs = 7 * 24 * 3600 * 1000
}) {
    return new Promise((resolve) => {
        if (!source || !target) {
            resolve({ code: -1, copied: 0, bytes: 0, output: 'missing source or target' });
            return;
        }
        let args;
        if (process.platform === 'win32') {
            args = [
                source,
                target,
                '/E',
                '/COPY:DAT',
                '/DCOPY:DAT',
                '/R:1',
                '/W:1',
                '/NP',
                '/MT:16',
                '/NJH',
                '/NJS'
            ];
        }
        if (!args) {
            resolve({ code: -1, copied: 0, bytes: 0, output: 'robocopy is Windows only' });
            return;
        }

        const child = spawn('robocopy', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        onSpawn?.(child);

        let copied = 0;
        let bytes = 0;
        let output = '';
        let settled = false;
        const finish = (code, extra) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({
                code,
                copied,
                bytes,
                totalFiles,
                output: ((output || '') + (extra || '')).slice(-65536)
            });
        };
        const timer = setTimeout(() => {
            killTree(child);
            finish(-1, '\n[timeout]');
        }, timeoutMs);

        for (const stream of [child.stdout, child.stderr]) {
            const decoder = createLineDecoder();
            const handle = (line) => {
                const parsed = parseRobocopyLine(line);
                if (parsed && parsed.error) {
                    output += parsed.error + '\n';
                    onLine(parsed.error);
                    return;
                }
                if (parsed) {
                    copied += 1;
                    bytes += parsed.bytes;
                    onFile?.(copied, bytes);
                    return;
                }
                const text = line.trim();
                if (text) {
                    output += text + '\n';
                    onLine(text);
                }
            };
            stream.on('data', (data) => decoder.push(data).forEach(handle));
            stream.on('end', () => decoder.flush().forEach(handle));
        }
        child.on('error', (error) => {
            onLine(String(error.message || error));
            finish(-1);
        });
        child.on('close', (code) => finish(typeof code === 'number' ? code : -1));
    });
}

module.exports = {
    resolveEnvRoot,
    isEnvRoot,
    isEmptyDir,
    dirStats,
    freeSpace,
    runRobocopy,
    parseRobocopyLine,
    killTree
};

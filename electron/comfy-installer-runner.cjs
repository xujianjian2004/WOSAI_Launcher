'use strict';

/** Cancellable child-process runner and base Python probe for the installer. */

const fs = require('fs');
const { spawn, execFile } = require('child_process');
const { createLineDecoder } = require('./encoding.cjs');
const { gitProcessEnv } = require('./child-run.cjs');
const { fail, isDir, isFile, firstLine } = require('./shared-util.cjs');

/** Kill a child and everything it spawned (git helpers keep files locked on Windows). */
function killChild(child) {
    if (!child || !child.pid) return;
    if (process.platform === 'win32') {
        execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    } else {
        try {
            child.kill();
        } catch (_error) {
            /* already gone */
        }
    }
}

/**
 * Run a child process to completion, streaming decoded lines and honouring a
 * cancellation token. Mirrors the `run` used by custom-nodes but adds abort.
 */
function run(exe, args, { cwd, timeoutMs = 120000, idleTimeoutMs = 0, onLog = () => {}, token = null } = {}) {
    return new Promise((resolve, reject) => {
        if (!exe) {
            reject(Object.assign(new Error('missing executable'), { code: 'MISSING_EXECUTABLE' }));
            return;
        }
        let child;
        try {
            child = spawn(exe, args, {
                cwd,
                env: gitProcessEnv({
                    PYTHONUTF8: '1',
                    PYTHONIOENCODING: 'utf-8',
                    GIT_TERMINAL_PROMPT: '0',
                    GIT_CONFIG_NOSYSTEM: '1',
                    GCM_INTERACTIVE: 'never'
                }),
                windowsHide: true,
                shell: false,
                stdio: ['ignore', 'pipe', 'pipe']
            });
        } catch (error) {
            reject(error);
            return;
        }
        if (token) token.child = child;

        let output = '';
        let settled = false;
        let lastOutput = Date.now();
        let timedOut = false;

        const finish = (error, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (idle) clearInterval(idle);
            if (token) token.child = null;
            if (error) reject(error);
            else resolve(value);
        };
        const abort = (code) => {
            timedOut = true;
            killChild(child);
            const error = new Error((output || '').trim() || code);
            error.code = code;
            finish(error);
        };
        const timer = setTimeout(() => abort('PROCESS_TIMEOUT'), timeoutMs);
        // A clone/pip that stops emitting for a while is dead, not merely slow:
        // both report progress continuously while transferring.
        const idle = idleTimeoutMs
            ? setInterval(() => {
                  if (token && token.cancelled) {
                      killChild(child);
                      finish(Object.assign(new Error('CANCELLED'), { code: 'CANCELLED' }));
                      return;
                  }
                  if (Date.now() - lastOutput > idleTimeoutMs) abort('IDLE_TIMEOUT');
              }, 4000)
            : null;

        for (const stream of [child.stdout, child.stderr]) {
            if (!stream) continue;
            const decoder = createLineDecoder();
            const append = (line) => {
                lastOutput = Date.now();
                output = (output + line + '\n').slice(-65536);
                onLog(line);
            };
            stream.on('data', (data) => decoder.push(data).forEach(append));
            stream.on('end', () => decoder.flush().forEach(append));
        }
        child.on('error', (error) => finish(error));
        child.on('close', (code) => {
            if (token && token.cancelled) {
                finish(Object.assign(new Error('CANCELLED'), { code: 'CANCELLED' }));
                return;
            }
            if (code === 0 && !timedOut) {
                finish(null, output);
                return;
            }
            const reason = timedOut ? 'PROCESS_TIMEOUT' : `PROCESS_FAILED_${code}`;
            const error = new Error((output || '').trim() || reason);
            error.code = reason;
            finish(error);
        });

        // Cancellation can arrive before the first output tick.
        if (token) {
            const check = setInterval(() => {
                if (token.cancelled) {
                    clearInterval(check);
                    killChild(child);
                } else if (settled) clearInterval(check);
            }, 300);
        }
    });
}

function execCapture(exe, args, { timeoutMs = 15000 } = {}) {
    return new Promise((resolve) => {
        execFile(exe, args, { timeout: timeoutMs, windowsHide: true }, (error, stdout) => {
            if (error) resolve(null);
            else resolve(stdout);
        });
    });
}

/**
 * Find a system Python usable as a venv base. Prefers the `py -3` launcher
 * (avoids the Microsoft Store `python.exe` stub that is not a real interpreter)
 * and validates the returned executable is a genuine, non-Store install.
 */
async function detectBasePython(customPath) {
    const probes = [];
    if (customPath && String(customPath).trim()) probes.push({ exe: String(customPath).trim(), args: [] });
    probes.push({ exe: 'py', args: ['-3'] });
    probes.push({ exe: 'python', args: [] });
    probes.push({ exe: 'python3', args: [] });

    for (const probe of probes) {
        const out = await execCapture(probe.exe, [
            ...probe.args,
            '-c',
            'import sys;print(sys.version_info[0]);print(sys.executable)'
        ]);
        if (!out) continue;
        const lines = out
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);
        const major = Number(lines[0]);
        const executable = lines[1] || '';
        // NaN must be rejected too: `NaN < 3` is false and would let a probe with
        // unexpected output pass as Python 3.
        if (!Number.isInteger(major) || major < 3) continue;
        if (!executable || !isFile(fs, executable)) continue;
        // The WindowsApps stub resolves to a path containing 'WindowsApps'; it opens
        // the Store and cannot build a venv, so reject it.
        if (/\\WindowsApps\\/i.test(executable)) continue;
        return { executable, major, source: probe.exe === 'py' ? 'launcher' : 'path' };
    }
    return null;
}

module.exports = {
    fail,
    isDir,
    isFile,
    firstLine,
    run,
    detectBasePython
};

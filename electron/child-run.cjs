'use strict';

/**
 * Shared child-process and filesystem helpers for the custom-nodes service.
 * Bounded execution (total + idle timeout), UTF-8 decoding, bounded output and
 * Windows busy-file retry live here, isolated from business logic.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createLineDecoder } = require('./encoding.cjs');

function fail(code, message) {
    const error = new Error(message);
    error.code = code;
    throw error;
}

/**
 * Windows keeps a directory busy for a few milliseconds after a process wrote
 * into it (antivirus, indexer), so a rename can fail with EPERM even though
 * nothing of ours holds the folder. Retry briefly before giving up.
 */
function renameWithRetry(from, to, attempts = 6) {
    let lastError = null;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
        try {
            fs.renameSync(from, to);
            return;
        } catch (error) {
            if (error.code !== 'EPERM' && error.code !== 'EACCES' && error.code !== 'EBUSY') throw error;
            lastError = error;
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 80 * (attempt + 1));
        }
    }
    throw lastError;
}

/**
 * Environment for Git (and pip) child processes. Packing large repos is the
 * biggest memory spike; one pack thread plus disabled auto-gc keeps clone/fetch
 * bounded without changing fetched objects. Existing user GIT_CONFIG_* wins.
 */
function gitProcessEnv(extra = {}) {
    const base = { ...process.env };
    if (!base.GIT_CONFIG_COUNT && !base.GIT_CONFIG_PARAMETERS) {
        Object.assign(base, {
            GIT_CONFIG_COUNT: '2',
            GIT_CONFIG_KEY_0: 'pack.threads',
            GIT_CONFIG_VALUE_0: '1',
            GIT_CONFIG_KEY_1: 'gc.auto',
            GIT_CONFIG_VALUE_1: '0'
        });
    }
    return { ...base, ...extra };
}

const OUTPUT_LIMIT = 256 * 1024;

function formatBudget(ms) {
    return ms >= 1000 ? `${Math.round(ms / 1000)}s` : `${ms}ms`;
}

/**
 * Git errors often start with one reason line ("error: ... would be
 * overwritten") followed by thousands of file names. Surface the reason plus a
 * few examples instead of dumping the whole list into the log.
 */
function summarizeOutput(output, fallback) {
    const text = String(output || '').trim();
    if (!text) return fallback;
    if (text.length <= 4000) return text;
    const lines = text.split(/\r?\n/);
    let start = lines.findIndex((line) => /^\s*(fatal|error):/i.test(line));
    if (start < 0) start = 0;
    const snippet = lines
        .slice(start, start + 6)
        .map((line) => (line.length > 240 ? `${line.slice(0, 240)}…` : line));
    const omitted = lines.length - snippet.length;
    return omitted > 0 ? `${snippet.join('\n')}\n… (${omitted} more lines)` : snippet.join('\n');
}

function run(exe, args, { cwd, timeoutMs = 120000, idleTimeoutMs = 0, onLog = () => {} } = {}) {
    return new Promise((resolve, reject) => {
        if (!exe) {
            reject(Object.assign(new Error('missing executable'), { code: 'MISSING_EXECUTABLE' }));
            return;
        }
        const child = spawn(exe, args, {
            cwd,
            env: gitProcessEnv({
                PYTHONUTF8: '1',
                PYTHONIOENCODING: 'utf-8',
                GIT_TERMINAL_PROMPT: '0',
                GCM_INTERACTIVE: 'never'
            }),
            windowsHide: true,
            shell: false,
            stdio: ['ignore', 'pipe', 'pipe']
        });
        let output = '';
        let timedOut = false;
        let settled = false;
        // A git wrapper can leave a grandchild (git-remote-https) holding the
        // pipes after the parent exits, in which case 'close' never fires. Always
        // settle the promise, even if that means abandoning the process.
        const finish = (error, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (idle) clearInterval(idle);
            if (error) reject(error);
            else resolve(value);
        };
        let lastOutput = Date.now();
        const abort = (code) => {
            timedOut = true;
            child.kill();
            const prefix =
                code === 'IDLE_TIMEOUT'
                    ? `No output for ${formatBudget(idleTimeoutMs)}`
                    : `Timed out after ${formatBudget(timeoutMs)}`;
            const detail = summarizeOutput(output, '');
            const error = new Error(detail ? `${prefix}\n${detail}` : prefix);
            error.code = code;
            finish(error);
        };
        const timer = setTimeout(() => abort('PROCESS_TIMEOUT'), timeoutMs);
        const idle = idleTimeoutMs
            ? setInterval(() => {
                  if (Date.now() - lastOutput > idleTimeoutMs) abort('IDLE_TIMEOUT');
              }, 5000)
            : null;
        for (const stream of [child.stdout, child.stderr]) {
            const decoder = createLineDecoder();
            const append = (line) => {
                lastOutput = Date.now();
                output = (output + line + '\n').slice(-OUTPUT_LIMIT);
                onLog(line);
            };
            stream.on('data', (data) => decoder.push(data).forEach(append));
            stream.on('end', () => decoder.flush().forEach(append));
        }
        child.on('error', (error) => finish(error));
        child.on('close', (code) => {
            if (code === 0 && !timedOut) {
                finish(null, output);
                return;
            }
            const reason = timedOut ? 'PROCESS_TIMEOUT' : `PROCESS_FAILED_${code}`;
            const error = new Error(summarizeOutput(output, reason));
            error.code = reason;
            finish(error);
        });
    });
}

/** Read the origin URL straight from .git/config (no git spawn needed). */
function readRemoteUrl(dir) {
    try {
        const text = fs.readFileSync(path.join(dir, '.git', 'config'), 'utf8');
        const section = text.match(/\[remote\s+"origin"\]\s*([\s\S]*?)(?:\n\s*\[|$)/);
        if (!section) return '';
        const url = section[1].match(/^\s*url\s*=\s*(.+)$/m);
        return url ? url[1].trim() : '';
    } catch (_error) {
        return '';
    }
}

function formatDate(iso) {
    if (!iso) return '';
    const value = new Date(iso);
    if (Number.isNaN(value.getTime())) return iso;
    const pad = (n) => String(n).padStart(2, '0');
    return (
        `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ` +
        `${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`
    );
}

async function mapLimit(items, limit, worker) {
    const results = new Array(items.length);
    let cursor = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (cursor < items.length) {
            const index = cursor++;
            results[index] = await worker(items[index], index);
        }
    });
    await Promise.all(runners);
    return results;
}

module.exports = {
    fail,
    renameWithRetry,
    gitProcessEnv,
    run,
    summarizeOutput,
    readRemoteUrl,
    formatDate,
    mapLimit
};

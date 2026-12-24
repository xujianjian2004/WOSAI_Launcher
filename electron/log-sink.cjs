'use strict';

/**
 * Main-process console capture.
 *
 * The portable build runs without an attached console, so every console.*
 * diagnostic (75+ call sites using `[Scope]` prefixes) is invisible and lost.
 * Attaching here keeps the existing call sites untouched while:
 *   - buffering the most recent lines in memory (instant, for diagnostics),
 *   - appending them to <launcherDir>/launcher.log with size rotation.
 *
 * File writes are batched on a short timer so a log burst cannot flood the
 * event loop with sync-style appends; nothing here ever throws outward.
 */

const fs = require('fs');
const path = require('path');
const util = require('util');

const RING_LIMIT = 600;
const PENDING_LIMIT = 2000; // hard ceiling for the unflushed queue
const FLUSH_MS = 1000;
const MAX_LINE = 2000;
const ROTATE_BYTES = 512 * 1024;

function createLogSink() {
    const ring = [];
    let pending = [];
    let timer = null;
    let filePath = null;
    let attached = false;

    // Captured at attach time, not module load: test runners and dev tooling
    // may replace console methods in between.
    let originals = null;

    function formatArg(a) {
        if (typeof a === 'string') return a;
        try {
            return util.inspect(a, { depth: 2, breakLength: 200 });
        } catch (_e) {
            return String(a);
        }
    }

    function record(level, args) {
        const time = new Date().toISOString();
        let text;
        try {
            text = args.map(formatArg).join(' ');
        } catch (_e) {
            text = '[unformattable log args]';
        }
        if (text.length > MAX_LINE) text = text.slice(0, MAX_LINE) + '…';
        const line = `${time} ${level.toUpperCase().padEnd(5)} ${text}`;
        ring.push(line);
        if (ring.length > RING_LIMIT) ring.shift();
        pending.push(line);
        // If the file sink never attached (mkdir failed → filePath stays null),
        // scheduleFlush/flush never drain `pending`, so cap it: an unbounded queue
        // would grow the main-process heap for the whole session.
        if (pending.length > PENDING_LIMIT) pending.splice(0, pending.length - PENDING_LIMIT);
        scheduleFlush();
    }

    function scheduleFlush() {
        if (timer || !filePath) return;
        timer = setTimeout(flush, FLUSH_MS);
        if (timer.unref) timer.unref();
    }

    function flush() {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        if (!filePath || !pending.length) return;
        const batch = pending;
        pending = [];
        try {
            if (fs.existsSync(filePath) && fs.statSync(filePath).size > ROTATE_BYTES) {
                fs.renameSync(filePath, filePath + '.1'); // keep one previous generation
            }
            fs.appendFileSync(filePath, batch.join('\n') + '\n');
        } catch (_e) {
            // A broken log file must never break the launcher.
        }
    }

    function attach(dir, opts = {}) {
        if (attached) return;
        attached = true;
        originals = {
            log: console.log,
            info: console.info,
            warn: console.warn,
            error: console.error,
            debug: console.debug
        };
        try {
            fs.mkdirSync(dir, { recursive: true });
            filePath = path.join(dir, 'launcher.log');
        } catch (_e) {
            filePath = null;
        }

        const mirror = opts.mirror !== false; // keep devtools/terminal output in dev
        const wrap =
            (level, method) =>
            (...args) => {
                record(level, args);
                if (mirror && originals[method]) originals[method](...args);
            };
        console.log = wrap('info', 'log');
        console.info = wrap('info', 'info');
        console.debug = wrap('debug', 'debug');
        console.warn = wrap('warn', 'warn');
        console.error = wrap('error', 'error');
    }

    function detach() {
        if (!attached) return;
        if (originals) Object.assign(console, originals);
        flush();
        attached = false;
    }

    /** Most recent captured lines, oldest first. */
    function tail(count = 200) {
        return ring.slice(-count).join('\n');
    }

    return {
        attach,
        detach,
        tail,
        flush,
        get file() {
            return filePath;
        }
    };
}

// Single shared instance: main.cjs attaches once at boot.
module.exports = { createLogSink, sink: createLogSink() };

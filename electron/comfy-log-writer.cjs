'use strict';

/**
 * Durable ComfyUI server log capture.
 *
 * Until now the child's stdout/stderr lived only in the renderer's in-memory
 * window (5000 lines) — an early crash lost exactly the evidence a bug report
 * needs, and the diagnostics zip was left fishing for `comfyui.log` files that
 * ComfyUI only writes in some layouts. This tees every decoded line to
 * `<launcherDir>/.launcher/comfyui.log` with one-generation rotation, the same
 * shape as log-sink.cjs's launcher.log. Lines are appended synchronously:
 * ComfyUI emits at human scale (a burst of a few hundred import lines), so one
 * small append per line is cheaper than a batching timer with its own flush
 * race on crash. Nothing here ever throws outward into the launch path.
 */

const fs = require('fs');
const path = require('path');

const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;

function createComfyLogWriter({ file, maxBytes = DEFAULT_MAX_BYTES, fsImpl = fs }) {
    let bytes = null; // lazily stat'ed; rotation counter for the session
    let broken = false;
    let dirReady = false;

    function rotate() {
        // Keep exactly one previous generation (comfyui.log.1). On Windows the
        // replace-on-rename semantics make a second rotation simply overwrite it.
        try {
            fsImpl.renameSync(file, `${file}.1`);
            return true;
        } catch (_e) {
            return false;
        }
    }

    function writeLine(line) {
        if (broken) return false;
        try {
            if (!dirReady) {
                fsImpl.mkdirSync(path.dirname(file), { recursive: true });
                dirReady = true;
            }
            if (bytes === null) {
                try {
                    bytes = fsImpl.statSync(file).size;
                } catch (_e) {
                    bytes = 0;
                }
                // An oversized leftover from the previous session rotates out BEFORE
                // this session's first line, so the current file is always readable.
                if (bytes > maxBytes && rotate()) bytes = 0;
            }
            const text = `${new Date().toISOString()} ${line}\n`;
            // Rotate BEFORE the append that would cross the cap, so the live file
            // is never left missing between sessions of writes.
            if (bytes > 0 && bytes + Buffer.byteLength(text) > maxBytes) {
                if (!rotate()) {
                    broken = true;
                    return false;
                } // cannot rotate: stop, never grow unbounded
                bytes = 0;
            }
            fsImpl.appendFileSync(file, text);
            bytes += Buffer.byteLength(text);
            return true;
        } catch (_e) {
            broken = true; // disk full / permissions: never retry per line forever
            return false;
        }
    }

    // Sync appends need no close(); kept for API symmetry and future streaming.
    function close() {
        /* nothing buffered */
    }

    return {
        writeLine,
        close,
        get file() {
            return file;
        },
        get failed() {
            return broken;
        }
    };
}

module.exports = { createComfyLogWriter, DEFAULT_MAX_BYTES };

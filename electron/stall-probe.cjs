'use strict';

/**
 * Main-process stall probe (from ComfyUI-Mie-Package-Launcher utils/ui_stall_probe.py).
 *
 * The launcher runs long synchronous filesystem work (env scans, model probes)
 * on the Electron main process. When that blocks the event loop for seconds, the
 * renderer's IPC calls queue and the whole UI feels frozen, with nothing in the
 * log to say why.
 *
 * We sample the event-loop delay with perf_hooks. A healthy loop reports near-
 * zero lag; a real stall spikes. When measured delay crosses a threshold we log
 * the last marked operation so a maintainer learns *what* blocked, not just that
 * something did. The ring buffer is also folded into the one-click bug report.
 *
 * Single-threaded Node has no "other stacks" to dump (unlike a threaded Qt app),
 * so the useful signal here is delay + the operation marker, which is exactly
 * what maps to a frozen click.
 */

const fs = require('fs');
const path = require('path');

let monitor = null;
let timer = null;
let lastOp = 'idle';
let started = false;
const events = [];
const MAX_EVENTS = 100;

const DEFAULTS = { thresholdMs: 2500, sampleEveryMs: 1000 };

function appendLog(launcherDir, line) {
    try {
        const file = path.join(launcherDir, '.launcher', 'stall_probe.log');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.appendFileSync(file, line + '\n', 'utf8');
    } catch (_error) {
        /* never let the probe break the app */
    }
}

/** Mark the operation the main process is about to do (best-effort attribution). */
function markOp(label) {
    lastOp = String(label || 'idle').slice(0, 120);
}

/**
 * Start sampling. Idempotent. Uses histogram max (min) delay within the window,
 * which is stable against a single long-but-expected GC pause if the threshold is
 * set above them.
 */
function start(
    launcherDir,
    { thresholdMs = DEFAULTS.thresholdMs, sampleEveryMs = DEFAULTS.sampleEveryMs } = {}
) {
    if (started) return;
    started = true;
    try {
        const { monitorEventLoopDelay } = require('perf_hooks');
        monitor = monitorEventLoopDelay({ resolution: 20 });
        monitor.enable();
    } catch (error) {
        started = false;
        return;
    }
    let lastReport = 0;
    timer = setInterval(() => {
        try {
            // nanoseconds -> ms
            const meanMs = monitor.mean / 1e6;
            const maxMs = monitor.max / 1e6;
            monitor.reset();
            // Use mean as the primary signal so a lone max outlier (GC) does not spam.
            if (meanMs >= thresholdMs) {
                const now = Date.now();
                // Debounce identical back-to-back reports.
                if (now - lastReport > sampleEveryMs * 2) {
                    lastReport = now;
                    const entry = `${new Date().toISOString()} stall mean=${meanMs.toFixed(0)}ms max=${maxMs.toFixed(0)}ms op=${lastOp}`;
                    events.push(entry);
                    if (events.length > MAX_EVENTS) events.shift();
                    appendLog(launcherDir, entry);
                    console.warn('[stall]', entry);
                }
            }
        } catch (_error) {
            /* ignore sampling faults */
        }
    }, sampleEveryMs);
    if (timer && typeof timer.unref === 'function') timer.unref();
}

function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    if (monitor) {
        try {
            monitor.disable();
        } catch (_e) {}
        monitor = null;
    }
    started = false;
}

function snapshot() {
    return { started, thresholdMs: DEFAULTS.thresholdMs, lastOp, recent: events.slice(-20) };
}

module.exports = { start, stop, markOp, snapshot };

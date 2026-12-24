'use strict';

/**
 * Coalesces log entries into batches so a burst of stdout lines (ComfyUI can
 * emit hundreds per second at startup) becomes a handful of IPC messages
 * instead of hundreds — each renderer-side IPC triggers one state update, so
 * per-line sends freeze the console.
 *
 * Pure timing logic, injectable send/timer functions for unit tests.
 */

const DEFAULT_FLUSH_MS = 60;
const DEFAULT_FLUSH_SIZE = 200;

function createLogBatcher(send, opts = {}) {
    const flushMs = opts.flushMs || DEFAULT_FLUSH_MS;
    const flushSize = opts.flushSize || DEFAULT_FLUSH_SIZE;
    const setTimeoutFn = opts.setTimeout || ((fn, ms) => setTimeout(fn, ms));
    const clearTimeoutFn = opts.clearTimeout || ((t) => clearTimeout(t));

    let queue = [];
    let timer = null;

    function flush() {
        if (timer) {
            clearTimeoutFn(timer);
            timer = null;
        }
        if (!queue.length) return 0;
        const batch = queue;
        queue = [];
        send(batch);
        return batch.length;
    }

    function push(entry) {
        queue.push(entry);
        if (queue.length >= flushSize) {
            flush();
            return;
        }
        if (!timer)
            timer = setTimeoutFn(() => {
                timer = null;
                flush();
            }, flushMs);
    }

    return {
        push,
        flush,
        get pending() {
            return queue.length;
        }
    };
}

module.exports = { createLogBatcher, DEFAULT_FLUSH_MS, DEFAULT_FLUSH_SIZE };

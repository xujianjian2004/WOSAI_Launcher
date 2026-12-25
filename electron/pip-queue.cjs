'use strict';

/**
 * Process-wide FIFO mutex for tasks that write the shared Python environment
 * (site-packages) or the ComfyUI checkout: the core dependency sync after a
 * version switch (`run-update-script`) and every extension task that can end
 * in `pip install -r requirements.txt` (install / update / bulk update /
 * checkout).
 *
 * Two concurrent pip runs against one venv are a measured hazard (WinError 5
 * on a locked .pyd after pip already uninstalled what it replaced, plus
 * half-removed `~<package>` temp dirs). Before this queue the core sync and
 * the extension bulk update each had their own busy flag and happily ran pip
 * at the same time (log 2026-12-25: cv2.pyd refused while the requirements
 * sync was still downloading comfy-kitchen).
 *
 * The two named flows QUEUE (they are fire-and-continue background work);
 * paths that prefer to fail fast (env-page pip tasks, kernel upgrade) read
 * `isBusy()` and keep their existing BUSY semantics instead of waiting.
 *
 * Pure module state → unit-testable without Electron. Never nest acquires:
 * a holder must not await another acquire while it holds the turn.
 */

let tail = Promise.resolve();
let holders = 0;

/**
 * Wait for the current turn. Resolves with the release callback; call it
 * exactly once (try/finally) to hand the turn to the next waiter. The label
 * documents the holder at the call site (the queue itself stays label-free).
 */
function acquire(_label = '') {
    let release;
    const slot = new Promise((resolve) => {
        release = () => {
            holders -= 1;
            resolve();
        };
    });
    const previous = tail;
    tail = slot;
    holders += 1;
    return previous.then(() => release);
}

/** True while a holder is running or waiting to run. */
function isBusy() {
    return holders > 0;
}

/** Snapshot for logs/tests: active = releases not yet called, waiting = queued behind. */
function status() {
    return { busy: holders > 0, held: holders };
}

module.exports = { acquire, isBusy, status };

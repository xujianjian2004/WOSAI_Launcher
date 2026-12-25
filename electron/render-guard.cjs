'use strict';

/**
 * Render guard (Electron adaptation of ComfyUI-Mie-Package-Launcher's
 * core/render_guard.py).
 *
 * Qt's three modes map onto Chromium's GPU pipeline:
 *   auto   - default hardware compositing.
 *   compat - software compositing/rasterization, GPU process still used
 *            (--disable-gpu-compositing, --disable-gpu-rasterization).
 *   safe   - no GPU at all (app.disableHardwareAcceleration + --disable-gpu)
 *            plus the "safe UI" flag (drop blur / heavy transitions that a
 *            broken GL stack would stutter on).
 *
 * Escalation ladder (only up, never auto-down):  auto --graphics crash--> compat --crash--> safe.
 * The single hard part is *classifying* the previous exit so we never punish the
 * user for a reboot or a taskkill:
 *   - graphics_crash  -> escalate  (a GPU/renderer child process actually died)
 *   - clean           -> count toward auto-promote
 *   - user/unknown    -> neither (a normal force-quit is not a graphics fault)
 *
 * The signal is captured at *crash time* via app 'child-process-gone' /
 * 'render-process-gone' and persisted immediately, because an unresponsive or
 * hard-killed main process cannot run a classifier on its way out.
 *
 * After AUTO_PROMOTE_THRESHOLD consecutive clean exits from a non-auto mode we
 * fall back to auto, so a transient driver hiccup does not permanently downgrade
 * the launcher.
 *
 * Pure decision helpers are separated from the atomic file I/O so they can be
 * unit-tested without Electron (mirrors how environment.cjs stays testable).
 */

const path = require('path');
const fs = require('fs');

const MODES = ['auto', 'compat', 'safe'];
const AUTO_PROMOTE_THRESHOLD = 5;
const REASON = { graphicsCrash: 'graphics_crash', clean: 'clean', user: 'user_or_unknown' };

// ── pure helpers ────────────────────────────────────────────────────────────
function normalizeMode(mode) {
    return MODES.includes(mode) ? mode : 'auto';
}

/** One step up the ladder; 'safe' is the ceiling. */
function nextMode(mode) {
    const idx = MODES.indexOf(normalizeMode(mode));
    return MODES[Math.min(idx + 1, MODES.length - 1)];
}

/** Electron flags for a mode. `commandLine` entries are appended switches. */
function flagsForMode(mode) {
    const normalized = normalizeMode(mode);
    if (normalized === 'compat') {
        return {
            disableHardwareAcceleration: false,
            safeUi: false,
            commandLine: ['disable-gpu-compositing', 'disable-gpu-rasterization']
        };
    }
    if (normalized === 'safe') {
        return {
            disableHardwareAcceleration: true,
            safeUi: true,
            commandLine: ['disable-gpu', 'disable-software-rasterizer']
        };
    }
    return { disableHardwareAcceleration: false, safeUi: false, commandLine: [] };
}

/**
 * Decide the mode to boot with given the persisted prior state.
 * prior = { mode, lastReason, cleanCount, sinceMode }. Returns
 * { mode, escalated, promoted, reason }. Pure.
 */
function decideBootMode(prior) {
    const baseMode = normalizeMode(prior && prior.mode);
    // A real graphics crash from the last session escalates one step.
    if (prior && prior.lastReason === REASON.graphicsCrash) {
        const escalatedMode = nextMode(baseMode);
        return { mode: escalatedMode, escalated: true, promoted: false, reason: 'graphics_crash' };
    }
    // Otherwise honour the stored mode, auto-promoting back to auto after enough
    // clean exits (only when we are currently below auto, i.e. not already auto).
    const cleanCount = Number(prior && prior.cleanCount) || 0;
    if (baseMode !== 'auto' && cleanCount >= AUTO_PROMOTE_THRESHOLD) {
        return { mode: 'auto', escalated: false, promoted: true, reason: 'auto_promote' };
    }
    return { mode: baseMode, escalated: false, promoted: false, reason: 'inherit' };
}

// ── atomic I/O ──────────────────────────────────────────────────────────────
function stateFile(launcherDir) {
    return path.join(launcherDir, '.launcher', 'render_state.json');
}

function atomicWrite(target, payload) {
    try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const tmp = `${target}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
        fs.renameSync(tmp, target);
        return true;
    } catch (error) {
        console.error('[render_guard] write failed:', error && error.message);
        return false;
    }
}

function readState(launcherDir) {
    try {
        const raw = fs.readFileSync(stateFile(launcherDir), 'utf8');
        const obj = JSON.parse(raw);
        return obj && typeof obj === 'object' ? obj : {};
    } catch (_error) {
        return {};
    }
}

// ── module runtime (what the current process booted with) ───────────────────
const runtime = { mode: 'auto', safeUi: false, escalated: false, escalatedFrom: null, version: '' };

/**
 * Prepare at main-process module load (before app.whenReady, since the GPU flags
 * must be set before Chromium starts). Reads the prior state, decides + applies
 * the mode, and marks this run as 'running' (not yet clean).
 *
 * `app` is the Electron app object; optional so the pure tests can skip it.
 */
function prepare(launcherDir, app, { version = '', log = () => {} } = {}) {
    let prior = {};
    let decision;
    try {
        prior = readState(launcherDir);
        decision = decideBootMode(prior);
    } catch (error) {
        decision = { mode: 'auto', escalated: false, promoted: false, reason: 'fallback' };
    }

    const mode = decision.mode;
    const flags = flagsForMode(mode);

    if (app) {
        try {
            if (flags.disableHardwareAcceleration && typeof app.disableHardwareAcceleration === 'function') {
                app.disableHardwareAcceleration();
            }
            for (const switchName of flags.commandLine) app.commandLine.appendSwitch(switchName);
        } catch (error) {
            log(`apply flags failed: ${error && error.message}`);
        }
    }

    runtime.mode = mode;
    runtime.safeUi = flags.safeUi;
    runtime.escalated = decision.escalated;
    runtime.escalatedFrom = decision.escalated ? normalizeMode(prior.mode) : null;
    runtime.version = version;

    // Persist the running sentinel, preserving the clean counter semantics:
    // escalate/promote reset the counter; a plain inherit keeps the prior count.
    let cleanCount = Number(prior.cleanCount) || 0;
    if (decision.escalated || decision.promoted) cleanCount = 0;

    const now = new Date().toISOString();
    atomicWrite(stateFile(launcherDir), {
        phase: 'running',
        mode,
        lastReason: REASON.user, // overwritten by finish()/crash handlers below
        cleanCount,
        sinceMode: mode,
        startedAt: now,
        updatedAt: now,
        version
    });

    log(`mode=${mode} reason=${decision.reason} escalated=${decision.escalated}`);
    return { ...decision, safeUi: flags.safeUi };
}

/** Called once the window is confirmed up; nothing to do beyond the running phase,
 *  but kept as an explicit lifecycle hook (parity with the Qt design). */
function markRunning(launcherDir) {
    const prior = readState(launcherDir);
    if (prior.phase === 'running') return;
    atomicWrite(stateFile(launcherDir), { ...prior, phase: 'running', updatedAt: new Date().toISOString() });
}

/**
 * Persist a graphics crash the moment it is observed, so the next launch can act
 * on it even if this process is about to die unresponsively.
 */
function recordGraphicsCrash(launcherDir, detail = '') {
    const prior = readState(launcherDir);
    atomicWrite(stateFile(launcherDir), {
        ...prior,
        phase: 'crashed',
        mode: prior.mode || runtime.mode,
        lastReason: REASON.graphicsCrash,
        cleanCount: 0,
        crashDetail: String(detail).slice(0, 400),
        updatedAt: new Date().toISOString()
    });
}

/** Called on a graceful quit: mark clean + bump the auto-promote counter. */
function finish(launcherDir) {
    const prior = readState(launcherDir);
    // Only a session that was NOT already flagged as a graphics crash counts clean.
    const wasCrash = prior.lastReason === REASON.graphicsCrash || prior.phase === 'crashed';
    const cleanCount = wasCrash ? 0 : (Number(prior.cleanCount) || 0) + 1;
    atomicWrite(stateFile(launcherDir), {
        ...prior,
        phase: 'clean',
        mode: prior.mode || runtime.mode,
        lastReason: wasCrash ? REASON.graphicsCrash : REASON.clean,
        cleanCount,
        sinceMode: prior.mode || runtime.mode,
        finishedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
    });
}

/** Manual override from the UI (e.g. "Reset to default rendering"). */
function setMode(launcherDir, mode) {
    const normalized = normalizeMode(mode);
    const prior = readState(launcherDir);
    atomicWrite(stateFile(launcherDir), {
        ...prior,
        mode: normalized,
        lastReason: REASON.user, // a manual pick must not be treated as a crash
        cleanCount: 0,
        sinceMode: normalized,
        // A stale 'crashed' phase would make finish() re-flag the next exit as a
        // graphics crash, overriding the user's explicit reset on the next boot.
        phase: 'clean',
        crashDetail: undefined,
        updatedAt: new Date().toISOString()
    });
    runtime.mode = normalized;
    runtime.safeUi = flagsForMode(normalized).safeUi;
    return { mode: normalized, requiresRestart: true };
}

function current() {
    return {
        mode: runtime.mode,
        safeUi: runtime.safeUi,
        escalated: runtime.escalated,
        escalatedFrom: runtime.escalatedFrom,
        threshold: AUTO_PROMOTE_THRESHOLD
    };
}

module.exports = {
    MODES,
    AUTO_PROMOTE_THRESHOLD,
    REASON,
    normalizeMode,
    nextMode,
    flagsForMode,
    decideBootMode,
    stateFile,
    readState,
    prepare,
    markRunning,
    recordGraphicsCrash,
    finish,
    setMode,
    current
};

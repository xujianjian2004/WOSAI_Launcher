'use strict';

/**
 * Global hotkeys (Astral-style settings_hotkey_apply): two user-pickable
 * accelerators — show/hide the launcher window, and start/stop ComfyUI.
 *
 * The start/stop hotkey does NOT decide anything in main: it pushes
 * 'hotkey-start-stop' to the renderer, which owns the real start/stop flow
 * (mode, settings, busy guards). Main only owns the OS-level registration.
 *
 * validateAccelerator mirrors Electron's grammar closely enough to reject junk
 * before registration (a bad register() silently returns false and eats the
 * user's keystroke combination with no feedback).
 */

const MODIFIERS = new Set([
    'CommandOrControl',
    'Command',
    'Control',
    'Ctrl',
    'Alt',
    'Option',
    'AltGr',
    'Shift',
    'Super',
    'Meta',
    'Cmd',
    'CmdOrCtrl'
]);
const NAMED_KEYS = new Set([
    'Backspace',
    'Delete',
    'Insert',
    'Return',
    'Enter',
    'Up',
    'Down',
    'Left',
    'Right',
    'Space',
    'Tab',
    'Esc',
    'Escape',
    'Home',
    'End',
    'PageUp',
    'PageDown',
    'PrintScreen',
    'VolumeUp',
    'VolumeDown',
    'VolumeMute',
    'MediaPlayPause',
    'MediaStop',
    'MediaNextTrack',
    'MediaPreviousTrack'
]);

/** 'Ctrl+Alt+W', 'CommandOrControl+Shift+F5' → normalized; junk → null. */
function validateAccelerator(input) {
    const text = String(input || '').trim();
    if (!text) return null;
    const parts = text
        .split('+')
        .map((p) => p.trim())
        .filter(Boolean);
    if (parts.length < 2) return null; // a bare modifier steals the OS combo
    const key = parts[parts.length - 1];
    const mods = parts.slice(0, -1);
    if (!mods.every((m) => MODIFIERS.has(m))) return null;
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) return parts.join('+');
    if (NAMED_KEYS.has(key)) return parts.join('+');
    if (/^[A-Za-z0-9]$/.test(key)) return parts.join('+');
    return null;
}

let registered = [];

/** (Re)apply the user's picks. Handlers: { toggleWindow, startStop }. */
function applyHotkeys(settings, handlers) {
    const { globalShortcut } = require('electron');
    for (const combo of registered) {
        try {
            globalShortcut.unregister(combo);
        } catch (_e) {
            /* already gone */
        }
    }
    registered = [];
    const report = {};
    const bind = (raw, fn) => {
        const combo = validateAccelerator(raw);
        if (!combo) {
            if (raw) report[raw] = 'invalid';
            return;
        }
        try {
            const ok = globalShortcut.register(combo, fn);
            report[combo] = ok ? 'ok' : 'taken';
            if (ok) registered.push(combo);
        } catch (_error) {
            report[combo] = 'error';
        }
    };
    bind(settings && settings.hotkeyToggleWindow, () => handlers.toggleWindow());
    bind(settings && settings.hotkeyStartStop, () => handlers.startStop());
    return report;
}

function unregisterAll() {
    try {
        require('electron').globalShortcut.unregisterAll();
    } catch (_e) {
        /* not ready */
    }
    registered = [];
}

module.exports = { validateAccelerator, applyHotkeys, unregisterAll };

/**
 * Hotkey capture for the settings page: turn a KeyboardEvent into an Electron
 * accelerator string, and validate one (the main process re-validates with the
 * same grammar in electron/hotkey-service.cjs before registering).
 */

export function keyEventToAccelerator(event: {
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    key: string;
}): string | null {
    const k = event.key;
    // A lone modifier press is not a combo yet.
    if (k === 'Control' || k === 'Meta' || k === 'Alt' || k === 'Shift') return null;
    const mods: string[] = [];
    if (event.ctrlKey) mods.push('Ctrl');
    if (event.metaKey) mods.push('Super');
    if (event.altKey) mods.push('Alt');
    if (event.shiftKey) mods.push('Shift');
    if (!mods.length) return null; // refuse bare keys: they would steal typing

    let key = k;
    if (k === ' ') key = 'Space';
    else if (k === 'Escape') key = 'Esc';
    else if (k === 'ArrowUp') key = 'Up';
    else if (k === 'ArrowDown') key = 'Down';
    else if (k === 'ArrowLeft') key = 'Left';
    else if (k === 'ArrowRight') key = 'Right';
    else if (/^[a-z]$/.test(k)) key = k.toUpperCase();
    else if (
        !/^[A-Z0-9]$/.test(k) &&
        !/^F([1-9]|1[0-9]|2[0-4])$/.test(k) &&
        !['Backspace', 'Delete', 'Insert', 'Enter', 'Tab', 'Home', 'End', 'PageUp', 'PageDown'].includes(k)
    ) {
        return null;
    }
    return [...mods, key].join('+');
}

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
    'PageDown'
]);

/** Same grammar as the main-process validator: junk → null. */
export function validateAccelerator(input: string): string | null {
    const text = String(input || '').trim();
    if (!text) return null;
    const parts = text
        .split('+')
        .map((p) => p.trim())
        .filter(Boolean);
    if (parts.length < 2) return null;
    const key = parts[parts.length - 1];
    if (!parts.slice(0, -1).every((m) => MODIFIERS.has(m))) return null;
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key) || NAMED_KEYS.has(key) || /^[A-Za-z0-9]$/.test(key))
        return parts.join('+');
    return null;
}

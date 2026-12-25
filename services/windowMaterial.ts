import { useSyncExternalStore } from 'react';
import type { WindowMaterialChoice, WindowMaterialInfo } from '../types/app';
import { materialAlpha } from './theme';

/**
 * Renderer mirror of the main-process material resolver.
 *
 * The single state flag is the `native-material` class on <html> — components
 * never branch on material in JS; the CSS layer (styles/glass.css) flips the
 * chrome between solid and translucent off that one class, exactly like the
 * launcher's dark/light polarity. Anything that needs the resolved info (the
 * appearance page) subscribes through the hook.
 */

let current: WindowMaterialInfo | null = null;
// Render-guard veto lives in the renderer too: main only learns about safeUi
// through the URL flag, so every later material answer (picker click, slider
// drag) must keep the class off until the guard clears.
let renderSafeVeto = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

/** Re-apply the render-safe veto to a fresh answer from main. */
function normalize(info: WindowMaterialInfo | null): WindowMaterialInfo | null {
    if (!info) return info;
    return renderSafeVeto && info.active ? { ...info, active: false, reason: 'render-safe' } : info;
}

function applyClass(info: WindowMaterialInfo | null) {
    // A missing bridge (plain-browser dev) means "no native backdrop".
    const root = document.documentElement;
    root.classList.toggle('native-material', Boolean(info?.active));
    // The Apple-style specular body rides on top of the live backdrop only;
    // without an active material the chrome stays the plain solid theme surface.
    root.classList.toggle('liquid-glass', Boolean(info?.active && info.style === 'liquid'));
    applyMaterialAlpha();
}

/**
 * Paint the opacity preference into --mat-chrome-alpha. Owned here (not in
 * buildTokens) so a theme swap never clobbers it; call again after a theme
 * commit because the polarity (dark/light) changes the strength→alpha curve.
 */
export function applyMaterialAlpha() {
    const root = document.documentElement;
    if (!current || typeof current.strength !== 'number') {
        root.style.removeProperty('--mat-chrome-alpha');
        return;
    }
    const alpha = materialAlpha(current.strength, root.classList.contains('dark'));
    root.style.setProperty('--mat-chrome-alpha', String(alpha));
}

/** Read the truth from main; safeUi (render guard) additionally veto the class in CSS-less cases. */
export async function refreshWindowMaterial(opts?: { safeUi?: boolean }): Promise<WindowMaterialInfo | null> {
    if (opts && typeof opts.safeUi === 'boolean') renderSafeVeto = opts.safeUi;
    if (window.electronAPI?.getWindowMaterial) {
        try {
            current = normalize(await window.electronAPI.getWindowMaterial());
        } catch (_error) {
            /* keep the last known state */
            current = normalize(current);
        }
    } else {
        current = normalize(current);
    }
    applyClass(current);
    emit();
    return current;
}

/** Ask main to switch the material; returns the fresh resolution (null on a rejected choice). */
export async function chooseWindowMaterial(next: WindowMaterialChoice): Promise<WindowMaterialInfo | null> {
    if (!window.electronAPI?.setWindowMaterial) return current;
    try {
        const info = await window.electronAPI.setWindowMaterial({ choice: next });
        if (info) current = normalize(info);
    } catch (_error) {
        /* the previous resolution still holds */
    }
    applyClass(current);
    emit();
    return current;
}

/** Live-adjust the chrome opacity preference (0–100); persists in main. */
export async function setMaterialStrength(strength: number): Promise<WindowMaterialInfo | null> {
    if (!window.electronAPI?.setWindowMaterial) return current;
    try {
        const info = await window.electronAPI.setWindowMaterial({ strength });
        if (info) current = normalize(info);
    } catch (_error) {
        /* keep the last known state */
    }
    applyClass(current);
    emit();
    return current;
}

const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
};

export function useWindowMaterial() {
    const info = useSyncExternalStore(subscribe, () => current);
    return {
        info,
        choose: chooseWindowMaterial,
        setStrength: setMaterialStrength,
        refresh: refreshWindowMaterial
    };
}

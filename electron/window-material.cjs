'use strict';

/**
 * Native window material (Win11 backdrop) — the main-process half of the glass
 * layer. Mirrors the Nexus Cortex contract: one requested choice persisted in
 * window.json, one resolver that collapses (choice × OS support × user
 * transparency × render-guard) into a single applied material, and the SAME
 * resolved state reported back to the renderer so the CSS material layer can
 * never disagree with what DWM actually paints.
 *
 * Gates, in priority order:
 *   render-safe   — the GPU crash fallback must never keep a live blur stack;
 *   old-windows   — DWMWA_SYSTEMBACKDROP_TYPE needs Win11 22H2 (build 22621);
 *   transparency-off — the user turned off system transparency effects, and
 *        DWM would paint a dead grey slab instead of a blur (worse than solid);
 *   choice        — the user's own "off".
 * `auto` resolves to mica: mica samples the wallpaper once (cheap, calm) while
 * acrylic blurs live content behind the window, which is the risky one — so it
 * ships as the explicitly-chosen "experimental" option, never the default.
 */

const WINDOWS11_BACKDROP_MIN_BUILD = 22621;
// 'liquid' is the Apple-style option: DWM acrylic supplies the live bleed
// (nothing in CSS can blur what sits BEHIND the window), while the renderer
// layers the specular body over it — refraction ring, top light, sheen sweep.
// It is the `auto` resolution: the launcher's signature look, mica demoted to
// an explicit low-cost choice.
const CHOICES = ['auto', 'none', 'mica', 'acrylic', 'liquid'];

/** '10.0.26200' → 26200; anything without a real build number → 0. */
function parseBuild(release) {
    const parts = String(release || '').split('.');
    const major = Number(parts[0]);
    const build = Number(parts[2]);
    if (!Number.isInteger(major) || !Number.isInteger(build)) return 0;
    return major >= 10 ? build : 0;
}

/**
 * Read HKCU\...\Themes\Personalized\EnableTransparency without a shell
 * (execFile: the argument list never passes through cmd, so a path with
 * metacharacters can't become a command). Missing key / unreadable registry is
 * treated as enabled — the DWM default.
 */
function probeTransparencySetting() {
    return new Promise((resolve) => {
        const { execFile } = require('child_process');
        execFile(
            'reg',
            [
                'query',
                'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalized',
                '/v',
                'EnableTransparency'
            ],
            { timeout: 2000, windowsHide: true, encoding: 'utf8' },
            (error, stdout) => {
                if (error || !stdout) return resolve(true);
                const match = stdout.match(/EnableTransparency\s+REG_DWORD\s+0x([0-9a-f]+)/i);
                resolve(match ? parseInt(match[1], 16) !== 0 : true);
            }
        );
    });
}

function createWindowMaterial({
    platform = process.platform,
    release = require('os').release(),
    isSafeUi = () => false,
    read = () => ({}),
    persist = () => {},
    setOn = () => {},
    setColorOn = (win, color) => {
        if (typeof win.setBackgroundColor === 'function') win.setBackgroundColor(color);
    },
    baseColor = () => '#0a0e1a',
    probeSetting = probeTransparencySetting
} = {}) {
    // The async probe fills this; until then assume the DWM default (on) so the
    // very first window creation is not blocked on a registry read.
    let transparencyEnabled = true;

    let requested = CHOICES.includes(read().material) ? read().material : 'auto';
    // Chrome veil opacity 0–100 (0 = pure backdrop bleed, 100 = solid). 30 keeps
    // enough theme hue to stay recognisable while letting the blur read clearly.
    const storedStrength = Number(read().materialStrength);
    let strength = Number.isFinite(storedStrength)
        ? Math.min(100, Math.max(0, Math.round(storedStrength)))
        : 30;

    const osGate = () => {
        if (platform !== 'win32') return 'not-windows';
        if (parseBuild(release) < WINDOWS11_BACKDROP_MIN_BUILD) return 'old-windows';
        if (!transparencyEnabled) return 'transparency-off';
        return 'ok';
    };

    /** One pure answer for "what should the window look like right now". */
    const resolve = () => {
        if (isSafeUi()) {
            return {
                requested,
                strength,
                resolved: 'none',
                style: 'plain',
                active: false,
                reason: 'render-safe'
            };
        }
        const gate = osGate();
        if (gate !== 'ok') {
            return { requested, strength, resolved: 'none', style: 'plain', active: false, reason: gate };
        }
        if (requested === 'none') {
            return { requested, strength, resolved: 'none', style: 'plain', active: false, reason: 'off' };
        }
        // liquid rides on acrylic (the only backdrop that actually bleeds);
        // auto = liquid = acrylic + the renderer's specular layer.
        const liquid = requested === 'auto' || requested === 'liquid';
        const style = liquid ? 'liquid' : 'plain';
        const dwm = liquid ? 'acrylic' : requested;
        return {
            requested,
            strength,
            resolved: dwm,
            style,
            active: true,
            reason: 'ok'
        };
    };

    /**
     * Push the resolved material onto a live window (Electron may throw on old
     * shells). A DWM backdrop only shows through a transparent window base, so
     * the base colour flips with the material: transparent while active, the
     * remembered solid colour when off. Without this, switching material on at
     * runtime would silently keep the opaque base the window was born with.
     */
    const apply = (win) => {
        const info = resolve();
        if (win && !win.isDestroyed()) {
            try {
                if (info.active) {
                    setColorOn(win, '#00000000');
                    setOn(win, info.resolved);
                } else {
                    setOn(win, info.resolved);
                    setColorOn(win, baseColor());
                }
            } catch (error) {
                console.warn('[window-material] setBackgroundMaterial failed:', error?.message || error);
                return { ...info, resolved: 'none', active: false, reason: 'api-error' };
            }
        }
        return info;
    };

    /**
     * Validate → persist → apply. Accepts `{ choice?, strength? }` (the bare
     * string form still works for the choice). Returns the fresh resolved info,
     * or null when the payload carries nothing usable. Validation happens
     * before any state change, so a payload with one bad field never leaves the
     * in-memory choice out of sync with what was persisted.
     */
    const setRequested = (payload, win) => {
        const next = payload && typeof payload === 'object' ? payload : { choice: payload };
        let nextChoice = requested;
        let nextStrength = strength;
        let touched = false;
        if (next.choice !== undefined) {
            if (!CHOICES.includes(next.choice)) return null;
            nextChoice = next.choice;
            touched = true;
        }
        if (next.strength !== undefined) {
            const value = Number(next.strength);
            if (!Number.isFinite(value)) return null;
            nextStrength = Math.min(100, Math.max(0, Math.round(value)));
            touched = true;
        }
        if (!touched) return null;
        requested = nextChoice;
        strength = nextStrength;
        persist({ material: requested, materialStrength: strength });
        return apply(win);
    };

    /**
     * One-shot startup probe of the system transparency setting. Resolves to the
     * applied boolean. Runs before the window is created; a hung `reg` call must
     * never hold the window hostage — the 2s exec timeout plus this catch do that.
     */
    const probe = async () => {
        if (platform !== 'win32') return true;
        try {
            transparencyEnabled = await probeSetting();
        } catch (_error) {
            transparencyEnabled = true;
        }
        return transparencyEnabled;
    };

    const info = () => resolve();

    return { resolve, apply, setRequested, probe, info, CHOICES, parseBuild };
}

module.exports = {
    createWindowMaterial,
    probeTransparencySetting,
    WINDOWS11_BACKDROP_MIN_BUILD,
    CHOICES,
    parseBuild
};

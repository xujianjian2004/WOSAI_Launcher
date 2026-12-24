/**
 * Unified theme-switch animation: "星云涌现" (nebula bloom).
 *
 * One engine, three layers, all driven by the same clock:
 *   1. old world  : darkens behind the reveal (no blur, no scale, so the UI
 *                   never shifts and never shimmers)
 *   2. reveal     : the new palette blooms from the click through a FEATHERED
 *                   radial mask (soft edge, not a hard clip-path circle)
 *   3. corona     : one or more glowing rings ride just inside the edge
 *
 * Each theme only supplies a signature (ThemeFx). The engine never changes.
 * Needs the @property + mask rules in theme-fx.css. Chromium 156 (Electron 45)
 * supports View Transitions, @property and unprefixed mask-image.
 */

import type { ThemeId } from './theme';

export interface CoronaRing {
    /** Gradient thickness, px. */
    width: number;
    /** Peak opacity 0..1. */
    alpha: number;
    /** Extra px this ring trails behind the first one. */
    trail: number;
}

export interface ThemeFx {
    /** ms */
    duration: number;
    easing: string;
    /** Soft-edge width of the reveal mask, px. */
    feather: number;
    rings: CoronaRing[];
}

const SOFT = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** Original six palettes, "follow system", and any id without a signature. */
export const DEFAULT_FX: ThemeFx = {
    duration: 900,
    easing: SOFT,
    feather: 110,
    rings: [{ width: 90, alpha: 0.5, trail: 0 }]
};

/** Keys are ThemeIds; only the palettes that want a bespoke reveal appear here. */
export const THEME_FX: Partial<Record<ThemeId, ThemeFx>> = {
    // 天王星 冰川青  glacier: clean and cool, slightly slower middle.
    uranus: {
        duration: 1000,
        easing: 'cubic-bezier(0.4, 0, 0.1, 1)',
        feather: 160,
        rings: [{ width: 54, alpha: 0.6, trail: 0 }]
    }
};

export const themeFx = (id: ThemeId): ThemeFx => THEME_FX[id] ?? DEFAULT_FX;

/**
 * Run the palette swap as a live-DOM reveal — NO View Transition.
 *
 * A View Transition keeps Chromium's pseudo-tree in the top layer for its
 * whole lifecycle — measured at ~270ms here even with zero pseudo animations
 * (this UI is heavy to snapshot: backdrop-blur glass everywhere) — and it
 * BLOCKS pointer input to the real DOM while active. That made every
 * mid-reveal card click hit the overlay instead of the button: the "have to
 * click twice" bug. `pointer-events: none` on the pseudo-tree does not
 * override it; it is implementation-level.
 *
 * So the reveal is built entirely from live elements:
 *   1. capture the OUTGOING page colour (the curtain's base),
 *   2. commit synchronously (apply → flushSync) — the click can never be lost,
 *   3. peel a feathered, ring-crowned curtain of the old colour open from the
 *      click point. The curtain is pointer-events:none, so the new UI is
 *      fully interactive underneath while it animates.
 * Visually this reads the same as the snapshot version (old surface dissolves
 * outward from the click, corona edge glows), with none of the input cost.
 */
export function runThemeReveal(apply: () => void, origin: { x: number; y: number }, fx: ThemeFx): void {
    const root = document.documentElement;
    const width = window.innerWidth;
    const height = window.innerHeight;
    const radius = Math.hypot(Math.max(origin.x, width - origin.x), Math.max(origin.y, height - origin.y));
    // The mask is fully open once (reveal - feather) clears the farthest corner.
    const end = radius + fx.feather;

    // Read the outgoing palette BEFORE the commit flips the tokens.
    const base = getComputedStyle(root).getPropertyValue('--gray-900').trim();

    root.style.setProperty('--vt-x', `${origin.x}px`);
    root.style.setProperty('--vt-y', `${origin.y}px`);
    root.style.setProperty('--feather', `${fx.feather}px`);

    const veil = document.createElement('div');
    veil.className = 'theme-veil';
    if (base) veil.style.setProperty('--veil-base', base);
    // Inline opacity 1: the first painted frame already covers, so the freshly
    // committed UI never flashes through before the fade animation applies.
    veil.style.opacity = '1';
    const rings: HTMLElement[] = [];
    for (const spec of fx.rings) {
        const el = document.createElement('div');
        el.className = 'theme-corona';
        el.style.setProperty('--corona-w', `${spec.width}px`);
        el.style.setProperty('--corona-a', String(spec.alpha));
        veil.appendChild(el);
        rings.push(el);
    }

    apply();
    document.body.appendChild(veil);

    const timing = { duration: fx.duration, easing: fx.easing, fill: 'forwards' as const };
    // Hold the curtain, then dissolve it in the last stretch while the mask
    // peels it open from the click point.
    veil.animate(
        { opacity: [1, 1, 0] },
        { duration: fx.duration, easing: 'steps(1, end)', fill: 'forwards' }
    );
    veil.animate({ '--reveal': ['0px', `${end}px`] }, timing);
    // Corona rings ride just inside the soft edge and fade in the last 30%.
    fx.rings.forEach((spec, i) => {
        const target = Math.max(0, end - fx.feather * 0.5 - spec.trail);
        rings[i]?.animate(
            { '--corona-r': ['0px', `${target}px`], opacity: [0, 1, 1, 0], offset: [0, 0.12, 0.7, 1] },
            { duration: fx.duration, easing: fx.easing, fill: 'forwards' }
        );
    });

    setTimeout(() => {
        veil.remove();
    }, fx.duration + 80);
}

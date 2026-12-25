import React, {
    createContext,
    useCallback,
    useContext,
    useState,
    useEffect,
    useLayoutEffect,
    useMemo,
    ReactNode
} from 'react';
import { flushSync } from 'react-dom';
import {
    ThemeId,
    ThemePreference,
    THEMES,
    DEFAULT_THEME_ID,
    THEME_MIGRATIONS,
    buildTokens,
    bannerFor,
    themeById
} from './services/theme';
import { runThemeReveal, themeFx } from './services/themeFx';
import { applyMaterialAlpha } from './services/windowMaterial';

interface ThemeContextType {
    themeId: ThemeId;
    /** The stored palette choice. ('follow system' was retired; old values
        migrate to the default on first read.) */
    preference: ThemePreference;
    /** Surface polarity of the current theme, for anything that cares (hero scrim). */
    base: 'dark' | 'light';
    /** Achromatic theme: decorative hues are folded to grey. */
    monochrome: boolean;
    /** Committed palette + the custom hero banner override, if one is set. */
    banner: string;
    /** Stored custom banner as a data URL ('' when none). */
    customBanner: string;
    /** Install (path) or clear (null) the custom banner; returns the new data URL. */
    setCustomBanner: (
        sourcePath: string | null
    ) => Promise<{ ok: boolean; dataUrl?: string; message?: string }>;
    /** Install the crop dialog's canvas export (data URL) as the custom banner. */
    setCustomBannerData: (
        dataUrl: string | null
    ) => Promise<{ ok: boolean; dataUrl?: string; message?: string }>;
    /**
     * @param origin Viewport point the new palette grows from (the card that was
     * clicked). Defaults to the window centre.
     */
    setThemeId: (id: ThemeId, origin?: { x: number; y: number }) => void;
    /** Switch to an explicit palette. */
    setPreference: (next: ThemePreference, origin?: { x: number; y: number }) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

const ID_KEY = 'launcher_theme_id';
const LEGACY_MODE_KEY = 'launcher_theme';

const readPreference = (): ThemePreference => {
    // localStorage can throw (SecurityError under restricted origins, quota, a
    // corrupt backing file). A throw here runs inside useState() during the first
    // render and would white-screen the whole app, so guard both ends and fall
    // back to the default theme on any failure.
    let saved: string | null = null;
    let legacy: string | null = null;
    try {
        saved = localStorage.getItem(ID_KEY);
    } catch (_error) {
        return DEFAULT_THEME_ID;
    }
    // Retired palettes land on their migration target (services/theme.ts
    // THEME_MIGRATIONS): 流沙金/深海蓝/跟随系统 → 暮色黑, 苔原绿 → 青松绿,
    // and the 2026-12 hue simplification 晴空蓝 → 暮色黑, 环影金/琥珀棕 → 落日橙.
    // Guard against prototype keys ('constructor', '__proto__') in tampered
    // storage: THEME_MIGRATIONS[saved] would resolve to an inherited function.
    const migrated =
        saved && Object.prototype.hasOwnProperty.call(THEME_MIGRATIONS, saved)
            ? THEME_MIGRATIONS[saved]
            : undefined;
    if (migrated) {
        try {
            localStorage.setItem(ID_KEY, migrated);
        } catch (_error) {
            /* best-effort */
        }
        return migrated;
    }
    if (THEMES.some((item) => item.id === saved)) return saved as ThemeId;
    // Migration: the old build stored a mode, not a theme.
    try {
        legacy = localStorage.getItem(LEGACY_MODE_KEY);
    } catch (_error) {
        /* ignore */
    }
    if (legacy === 'light') return 'elegantWhite';
    return DEFAULT_THEME_ID;
};

export const ThemeProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const [preference, setPreferenceState] = useState<ThemePreference>(readPreference);

    // Custom hero banner override (Astral-style background image). Loaded once
    // from main (it lives next to the launcher config) and kept in memory.
    const [customBanner, setCustomBannerState] = useState('');
    useEffect(() => {
        if (!window.electronAPI?.getCustomBanner) return;
        window.electronAPI
            .getCustomBanner()
            .then((res) => {
                if (res?.ok && res.dataUrl) setCustomBannerState(res.dataUrl);
            })
            .catch(() => {
                /* demo mode / no banner */
            });
    }, []);
    const setCustomBanner = useCallback(async (sourcePath: string | null) => {
        if (!window.electronAPI?.setCustomBanner) return { ok: false, message: 'Electron API unavailable' };
        const res = await window.electronAPI.setCustomBanner(sourcePath);
        if (res?.ok) setCustomBannerState(res.dataUrl || '');
        return res;
    }, []);
    const setCustomBannerData = useCallback(async (dataUrl: string | null) => {
        if (!window.electronAPI?.setCustomBannerData)
            return { ok: false, message: 'Electron API unavailable' };
        const res = await window.electronAPI.setCustomBannerData(dataUrl);
        if (res?.ok) setCustomBannerState(res.dataUrl || '');
        return res;
    }, []);

    const themeId = preference;

    const definition = themeById(themeId);

    // Paint before the first frame: the tokens are what every component reads.
    useLayoutEffect(() => {
        const root = document.documentElement;
        const tokens = buildTokens(definition);
        for (const [variable, value] of Object.entries(tokens)) {
            root.style.setProperty(variable, value);
        }
        root.classList.remove('dark', 'light');
        root.classList.add(definition.base);
        // The material opacity curve is polarity-aware, so a palette flip that
        // crosses dark↔light re-paints --mat-chrome-alpha (owned by the
        // windowMaterial service, never by buildTokens).
        applyMaterialAlpha();
        // And the native side follows the same polarity: mica's tint + native
        // controls render dark on dark palettes even when Windows itself is light.
        void window.electronAPI?.setWindowTheme?.(definition.base)?.catch(() => {
            /* cosmetic */
        });

        // Report the page colour so the next launch opens on the same one. The
        // main process only records it: repainting the frame now would cost a
        // full native repaint without changing anything on screen.
        const [r, g, b] = tokens['--gray-900'].trim().split(/\s+/).map(Number);
        const hex = '#' + [r, g, b].map((channel) => channel.toString(16).padStart(2, '0')).join('');
        void window.electronAPI?.setWindowBackground?.(hex)?.catch(() => {
            /* cosmetic */
        });
    }, [definition]);

    // Warm the banner images while the app is idle. Chasing the palette swaps
    // the banner source, and decoding a 2010x720 frame during the reveal reads
    // as a hitch.
    useEffect(() => {
        const timer = window.setTimeout(() => {
            for (const theme of THEMES) {
                const image = new Image();
                image.src = bannerFor(theme.id);
                void image.decode?.().catch(() => {
                    /* a missing banner is not fatal */
                });
            }
        }, 1200);
        return () => window.clearTimeout(timer);
    }, []);

    useEffect(() => {
        // Same reason as readPreference: a throwing localStorage.setItem must not
        // break rendering / the theme switch — persisting is best-effort.
        try {
            localStorage.setItem(ID_KEY, preference);
            localStorage.removeItem(LEGACY_MODE_KEY);
        } catch (_error) {
            /* storage disabled — theme still applies for this session */
        }
    }, [preference]);

    /**
     * The palette swap is the biggest repaint the app does, so it gets the one
     * animation worth spending on: the "星云涌现" reveal (services/themeFx),
     * where a curtain of the outgoing colour peels open from the clicked card
     * through a feathered mask, crowned by glowing rings. It is built purely
     * from live DOM — no View Transition, whose top-layer snapshot blocks
     * pointer input for its whole lifecycle (measured ~270ms+ even with no
     * pseudo animations on this glass-heavy UI) and used to swallow
     * mid-reveal clicks, forcing the user to click twice.
     *
     * With reduced motion the switch is instant, which is exactly what a
     * palette change should be when animation is off.
     */
    const setPreference = useCallback(
        (next: ThemePreference, origin?: { x: number; y: number }) => {
            // Re-committing the current palette is a no-op: no pointless reveal.
            if (next === preference) return;

            const apply = () => {
                flushSync(() => setPreferenceState(next));
            };

            const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            if (reduced) {
                apply();
                return;
            }

            const width = window.innerWidth;
            const height = window.innerHeight;
            const x = origin?.x ?? width / 2;
            const y = origin?.y ?? height / 2;

            // The reveal is live-DOM only (no View Transition): the commit runs
            // synchronously right here, so a click can never be swallowed by a
            // transition overlay — and the UI stays fully interactive while the
            // curtain peels open from the clicked card.
            runThemeReveal(apply, { x, y }, themeFx(next));
        },
        [preference]
    );

    const setThemeId = useCallback(
        (next: ThemeId, origin?: { x: number; y: number }) => {
            setPreference(next, origin);
        },
        [setPreference]
    );

    const value = useMemo<ThemeContextType>(
        () => ({
            themeId,
            preference,
            base: definition.base,
            monochrome: Boolean(definition.monochrome),
            setThemeId,
            setPreference,
            customBanner,
            setCustomBanner,
            setCustomBannerData,
            banner: customBanner || bannerFor(themeId)
        }),
        [
            themeId,
            preference,
            definition.base,
            definition.monochrome,
            setThemeId,
            setPreference,
            customBanner,
            setCustomBanner,
            setCustomBannerData
        ]
    );

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => {
    const context = useContext(ThemeContext);
    if (!context) {
        throw new Error('useTheme must be used within ThemeProvider');
    }
    return context;
};

import React, { createContext, useCallback, useContext, useState, useEffect, useLayoutEffect, useMemo, useRef, ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ThemeId, ThemePreference, THEMES, DEFAULT_THEME_ID, buildTokens, bannerFor, themeById, resolveThemePreference } from './services/theme';

interface ThemeContextType {
    themeId: ThemeId;
    /** The stored choice: a palette id, or 'system' to follow the OS. */
    preference: ThemePreference;
    /** Surface polarity of the current theme, for anything that cares (hero scrim). */
    base: 'dark' | 'light';
    /** Achromatic theme: decorative hues are folded to grey. */
    monochrome: boolean;
    banner: string;
    /**
     * @param origin Viewport point the new palette grows from (the card that was
     * clicked). Defaults to the window centre.
     */
    setThemeId: (id: ThemeId, origin?: { x: number; y: number }) => void;
    /** Pick an explicit palette or hand control back to the operating system. */
    setPreference: (next: ThemePreference, origin?: { x: number; y: number }) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

const ID_KEY = 'launcher_theme_id';
/** Long enough to read as a reveal, short enough not to hold the switch up. */
const THEME_REVEAL_MS = 460;
const LEGACY_MODE_KEY = 'launcher_theme';

const readPreference = (): ThemePreference => {
    const saved = localStorage.getItem(ID_KEY) as string | null;
    // 流沙金 was replaced by 暮色黑; keep the choice for anyone who had it.
    if (saved === 'gold') {
        localStorage.setItem(ID_KEY, 'dusk');
        return 'dusk';
    }
    if (saved === 'system') return 'system';
    if (THEMES.some(item => item.id === saved)) return saved as ThemeId;
    // Migration: the old build stored a mode, not a theme.
    const legacy = localStorage.getItem(LEGACY_MODE_KEY);
    if (legacy === 'light') return 'elegantWhite';
    return DEFAULT_THEME_ID;
};

const DARK_QUERY = '(prefers-color-scheme: dark)';

export const ThemeProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const [preference, setPreferenceState] = useState<ThemePreference>(readPreference);
    // Chromium reports the operating system's appearance, and keeps reporting
    // it: the listener below re-resolves the palette when the OS flips.
    const [systemPrefersDark, setSystemPrefersDark] = useState(() => window.matchMedia(DARK_QUERY).matches);

    const themeId = resolveThemePreference(preference, systemPrefersDark);

    const definition = themeById(themeId);

    useEffect(() => {
        const media = window.matchMedia(DARK_QUERY);
        const update = (event: MediaQueryListEvent) => setSystemPrefersDark(event.matches);
        media.addEventListener('change', update);
        return () => media.removeEventListener('change', update);
    }, []);

    // Paint before the first frame: the tokens are what every component reads.
    const paintedOnce = useRef(false);
    useLayoutEffect(() => {
        const root = document.documentElement;
        const tokens = buildTokens(definition);
        for (const [variable, value] of Object.entries(tokens)) {
            root.style.setProperty(variable, value);
        }
        root.classList.remove('dark', 'light');
        root.classList.add(definition.base);

        // Hand the page colour to the window chrome: the frame around the page
        // matches the palette, and the next launch opens on the same colour.
        // On a switch this waits for the reveal to finish - repainting the
        // native frame mid-transition costs a frame.
        const [r, g, b] = tokens['--gray-900'].trim().split(/\s+/).map(Number);
        const hex = '#' + [r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join('');
        const delay = paintedOnce.current ? THEME_REVEAL_MS + 40 : 0;
        paintedOnce.current = true;
        const timer = window.setTimeout(() => {
            void window.electronAPI?.setWindowBackground?.(hex)?.catch(() => { /* cosmetic */ });
        }, delay);
        return () => window.clearTimeout(timer);
    }, [definition]);

    // Warm the banner images while the app is idle. Chasing the palette swaps
    // the banner source, and decoding a 2010x720 frame during the reveal reads
    // as a hitch.
    useEffect(() => {
        const timer = window.setTimeout(() => {
            for (const theme of THEMES) {
                const image = new Image();
                image.src = bannerFor(theme.id);
                void image.decode?.().catch(() => { /* a missing banner is not fatal */ });
            }
        }, 1200);
        return () => window.clearTimeout(timer);
    }, []);

    useEffect(() => {
        localStorage.setItem(ID_KEY, preference);
        localStorage.removeItem(LEGACY_MODE_KEY);
    }, [preference]);

    /**
     * The palette swap is the biggest repaint the app does, so it gets the one
     * animation worth spending on: a View Transition where the incoming theme
     * grows out of the card that was clicked. Chromium paints the whole window
     * as two snapshots, so nothing reflows and no property has to be animated.
     *
     * Without View Transitions — or with reduced motion — the switch is instant,
     * which is exactly what a palette change should be when animation is off.
     */
    const setPreference = useCallback((next: ThemePreference, origin?: { x: number; y: number }) => {
        if (next === preference) return;

        const apply = () => {
            flushSync(() => setPreferenceState(next));
        };

        // "Follow the system" can resolve to the palette already on screen, so
        // the preference still changes while the paint stays put.
        if (resolveThemePreference(next, systemPrefersDark) === themeId) {
            apply();
            return;
        }

        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduced || typeof document.startViewTransition !== 'function') {
            apply();
            return;
        }

        const width = window.innerWidth;
        const height = window.innerHeight;
        const x = origin?.x ?? width / 2;
        const y = origin?.y ?? height / 2;
        // Radius to the farthest corner, so the circle always covers the window.
        const radius = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));

        const transition = document.startViewTransition(apply);
        transition.ready
            .then(() => {
                document.documentElement.animate(
                    { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
                    {
                        duration: THEME_REVEAL_MS,
                        easing: 'ease-in-out',
                        fill: 'forwards',
                        pseudoElement: '::view-transition-new(root)',
                    }
                );
            })
            .catch(() => { /* a newer switch interrupted this one */ });
    }, [preference, systemPrefersDark, themeId]);

    const setThemeId = useCallback((next: ThemeId, origin?: { x: number; y: number }) => {
        setPreference(next, origin);
    }, [setPreference]);

    const value = useMemo<ThemeContextType>(() => ({
        themeId,
        preference,
        base: definition.base,
        monochrome: Boolean(definition.monochrome),
        banner: bannerFor(themeId),
        setThemeId,
        setPreference
    }), [themeId, preference, definition.base, definition.monochrome, setThemeId, setPreference]);

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => {
    const context = useContext(ThemeContext);
    if (!context) {
        throw new Error('useTheme must be used within ThemeProvider');
    }
    return context;
};
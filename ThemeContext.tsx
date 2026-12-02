import React, { createContext, useCallback, useContext, useState, useEffect, useLayoutEffect, useMemo, ReactNode } from 'react';
import { ThemeId, THEMES, DEFAULT_THEME_ID, buildTokens, bannerFor, themeById } from './services/theme';

interface ThemeContextType {
    themeId: ThemeId;
    /** Surface polarity of the current theme, for anything that cares (hero scrim). */
    base: 'dark' | 'light';
    /** Achromatic theme: decorative hues are folded to grey. */
    monochrome: boolean;
    banner: string;
    setThemeId: (id: ThemeId) => void;
    /**
     * Set for one animation while the palette changes. The overlay needs both
     * palettes, so the outgoing id travels with it.
     */
    wash: { key: number; from: ThemeId; to: ThemeId; direction: 1 | -1 } | null;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

const ID_KEY = 'launcher_theme_id';
const LEGACY_MODE_KEY = 'launcher_theme';

const readThemeId = (): ThemeId => {
    const saved = localStorage.getItem(ID_KEY) as string | null;
    // 流沙金 was replaced by 暮色黑; keep the choice for anyone who had it.
    if (saved === 'gold') {
        localStorage.setItem(ID_KEY, 'dusk');
        return 'dusk';
    }
    if (THEMES.some(item => item.id === saved)) return saved as ThemeId;
    // Migration: the old build stored a mode, not a theme.
    const legacy = localStorage.getItem(LEGACY_MODE_KEY);
    if (legacy === 'light') return 'elegantWhite';
    return DEFAULT_THEME_ID;
};

export const ThemeProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const [themeId, setThemeIdState] = useState<ThemeId>(readThemeId);
    const [wash, setWash] = useState<ThemeContextType['wash']>(null);

    const definition = themeById(themeId);

    // Paint before the first frame: the tokens are what every component reads.
    useLayoutEffect(() => {
        const root = document.documentElement;
        for (const [variable, value] of Object.entries(buildTokens(definition))) {
            root.style.setProperty(variable, value);
        }
        root.classList.remove('dark', 'light');
        root.classList.add(definition.base);
    }, [definition]);

    useEffect(() => {
        localStorage.setItem(ID_KEY, themeId);
        localStorage.removeItem(LEGACY_MODE_KEY);
    }, [themeId]);

    // Drop the overlay once its animation has finished. 620ms covers the 520ms
    // sweep plus its fade-out tail.
    useEffect(() => {
        if (!wash) return;
        const timer = window.setTimeout(() => setWash(null), 620);
        return () => window.clearTimeout(timer);
    }, [wash]);

    const setThemeId = useCallback((next: ThemeId) => {
        if (next === themeId) return;
        const order = (id: ThemeId) => THEMES.findIndex(item => item.id === id);
        // The cards run 清晨 → 夜晚, so a later theme sweeps left-to-right and
        // going back feels like rewinding the same light.
        setWash({ key: Date.now(), from: themeId, to: next, direction: order(next) >= order(themeId) ? 1 : -1 });
        setThemeIdState(next);
    }, [themeId]);

    const value = useMemo<ThemeContextType>(() => ({
        themeId,
        base: definition.base,
        monochrome: Boolean(definition.monochrome),
        banner: bannerFor(themeId),
        setThemeId,
        wash
    }), [themeId, definition.base, definition.monochrome, setThemeId, wash]);

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => {
    const context = useContext(ThemeContext);
    if (!context) {
        throw new Error('useTheme must be used within ThemeProvider');
    }
    return context;
};
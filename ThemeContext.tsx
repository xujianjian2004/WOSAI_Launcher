import React, { createContext, useContext, useState, useEffect, useLayoutEffect, useMemo, ReactNode } from 'react';
import { ThemeId, THEMES, DEFAULT_THEME_ID, buildTokens, bannerFor, themeById } from './services/theme';

interface ThemeContextType {
    themeId: ThemeId;
    /** Surface polarity of the current theme, for anything that cares (hero scrim). */
    base: 'dark' | 'light';
    /** Achromatic theme: decorative hues are folded to grey. */
    monochrome: boolean;
    banner: string;
    setThemeId: (id: ThemeId) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

const ID_KEY = 'launcher_theme_id';
const LEGACY_MODE_KEY = 'launcher_theme';

const readThemeId = (): ThemeId => {
    const saved = localStorage.getItem(ID_KEY) as ThemeId | null;
    if (THEMES.some(item => item.id === saved)) return saved as ThemeId;
    // Migration: the old build stored a mode, not a theme.
    const legacy = localStorage.getItem(LEGACY_MODE_KEY);
    if (legacy === 'light') return 'elegantWhite';
    return DEFAULT_THEME_ID;
};

export const ThemeProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const [themeId, setThemeIdState] = useState<ThemeId>(readThemeId);

    const definition = themeById(themeId);

    // Paint before the first frame: the tokens are what every component reads.
    useLayoutEffect(() => {
        const root = document.documentElement;
        const tokens = buildTokens(definition);
        for (const [variable, value] of Object.entries(tokens)) {
            root.style.setProperty(variable, value);
        }
        // The workspace behind the cards carries the theme colour while the
        // cards themselves stay paper white, so page-level copy needs the
        // chrome's ink rather than the canvas ink.
        root.style.setProperty('--shell-page', `rgb(${tokens['--gray-900']})`);
        root.style.setProperty('--shell-fg', `rgb(${tokens['--gray-200']})`);
        root.style.setProperty('--shell-muted', `rgb(${tokens['--gray-400']})`);
        root.style.setProperty('--shell-border', `rgb(${tokens['--gray-700']})`);
        root.classList.remove('dark', 'light');
        root.classList.add(definition.base);
    }, [definition]);

    useEffect(() => {
        localStorage.setItem(ID_KEY, themeId);
        localStorage.removeItem(LEGACY_MODE_KEY);
    }, [themeId]);

    const value = useMemo<ThemeContextType>(() => ({
        themeId,
        base: definition.base,
        monochrome: Boolean(definition.monochrome),
        banner: bannerFor(themeId),
        setThemeId: next => setThemeIdState(next)
    }), [themeId, definition.base, definition.monochrome]);

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => {
    const context = useContext(ThemeContext);
    if (!context) {
        throw new Error('useTheme must be used within ThemeProvider');
    }
    return context;
};
import React, { createContext, useContext, useState, useEffect, useLayoutEffect, useMemo, ReactNode } from 'react';
import { ThemeId, ThemeMode, THEMES, DEFAULT_THEME, buildTokens, bannerFor, themeById } from './services/theme';

type Theme = ThemeMode;

interface ThemeContextType {
    /** Kept for the sidebar toggle and everything that only cares about dark/light. */
    theme: Theme;
    mode: ThemeMode;
    themeId: ThemeId;
    banner: string;
    toggleTheme: () => void;
    setMode: (mode: ThemeMode) => void;
    setThemeId: (id: ThemeId) => void;
    resetTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

const MODE_KEY = 'launcher_theme';
const ID_KEY = 'launcher_theme_id';

const readMode = (): ThemeMode => {
    const saved = localStorage.getItem(MODE_KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'dark';
};

const readThemeId = (mode: ThemeMode): ThemeId => {
    const saved = localStorage.getItem(ID_KEY) as ThemeId | null;
    return THEMES.some(item => item.id === saved) ? (saved as ThemeId) : DEFAULT_THEME[mode];
};

export const ThemeProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const [mode, setModeState] = useState<ThemeMode>(readMode);
    const [themeId, setThemeIdState] = useState<ThemeId>(() => readThemeId(readMode()));

    // Paint before the first frame: the tokens are what every component reads.
    useLayoutEffect(() => {
        const tokens = buildTokens(themeById(themeId), mode);
        const root = document.documentElement;
        for (const [variable, value] of Object.entries(tokens)) root.style.setProperty(variable, value);
    }, [themeId, mode]);

    useEffect(() => {
        document.documentElement.classList.remove('dark', 'light');
        document.documentElement.classList.add(mode);
        localStorage.setItem(MODE_KEY, mode);
        localStorage.setItem(ID_KEY, themeId);
    }, [mode, themeId]);

    const value = useMemo<ThemeContextType>(() => {
        // Light and dark ship with their own default theme; flipping the mode
        // while on a default swaps between them, an explicit choice is kept.
        const switchMode = (next: ThemeMode) => {
            setThemeIdState(current => (current === DEFAULT_THEME[mode] && current !== DEFAULT_THEME[next] ? DEFAULT_THEME[next] : current));
            setModeState(next);
        };

        return {
            theme: mode,
            mode,
            themeId,
            banner: bannerFor(themeId),
            toggleTheme: () => switchMode(mode === 'dark' ? 'light' : 'dark'),
            setMode: next => switchMode(next),
            setThemeId: next => setThemeIdState(next),
            resetTheme: () => setThemeIdState(DEFAULT_THEME[mode])
        };
    }, [mode, themeId]);

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => {
    const context = useContext(ThemeContext);
    if (!context) {
        throw new Error('useTheme must be used within ThemeProvider');
    }
    return context;
};
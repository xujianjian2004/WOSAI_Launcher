/**Theme catalogue: palettes, tokens and migration map.*/

export type ThemeMode = 'dark' | 'light';
export type ThemeId = 'elegantWhite' | 'matcha' | 'plum' | 'sunset' | 'dusk' | 'uranus';

export interface ThemeAnchors {
    /** Page background: the largest surface, carries the theme hue. */
    page: string;
    /** Sidebar, title bar, inset strips: one step away from the page. */
    rail: string;
    /** Panels and tables. */
    card: string;
    /** Hairlines, dividers, panel outlines. */
    border: string;
    text: string;
    muted: string;
    brand: string;
    /** Ink used on a brand-coloured fill (buttons, switches). */
    onBrand: string;
}

export interface ThemeDefinition {
    id: ThemeId;
    /** i18n key suffix under `themes.` */
    labelKey: string;
    /** Surface polarity this theme is built on. */
    base: ThemeMode;
    /** Strictly achromatic: decorative hues (metric tiles) fold down to grey. */
    monochrome?: boolean;
    /** Keeps its own dark surfaces instead of borrowing the light workspace. */
    fullDark?: boolean;
    anchors: ThemeAnchors;
}

// Ordered as one day: 清晨 → 白昼 → 正午 → 黄昏 → 日落 → 夜晚.
const DAY_THEMES: ThemeDefinition[] = [
    {
        id: 'elegantWhite',
        labelKey: 'elegantWhite',
        base: 'light',
        monochrome: true,
        anchors: {
            page: '#F2F2F2',
            rail: '#EAEAEA',
            card: '#FFFFFF',
            border: '#DCDCDC',
            text: '#111111',
            muted: '#636363',
            brand: '#111111',
            onBrand: '#FBF7F2'
        }
    },
    {
        id: 'matcha',
        labelKey: 'matcha',
        base: 'dark',
        anchors: {
            page: '#14270F',
            rail: '#1C3515',
            card: '#233A1D',
            border: '#395832',
            text: '#ECEFEC',
            muted: '#A3B1A0',
            brand: '#8CC46A',
            onBrand: '#12200A'
        }
    },
    {
        id: 'plum',
        labelKey: 'plum',
        base: 'dark',
        anchors: {
            page: '#270F18',
            rail: '#351521',
            card: '#3A1D27',
            border: '#583240',
            text: '#EFECED',
            muted: '#B1A0A6',
            brand: '#B24A6E',
            onBrand: '#FBF7F2'
        }
    },
    {
        id: 'sunset',
        labelKey: 'sunset',
        base: 'dark',
        // 落日橙 — one warm hue (17.5°) with a measured S/L ladder:
        // surfaces S 58→54→44→34% (L 10→15→17→27%), text/muted S 9–10%,
        // brand fill S 63% L 46% with a white label (AA 4.55:1). Every filled
        // or selected control shares this single orange instead of mixing
        // bright #F2703A with darker selection variants.
        anchors: {
            page: '#28130B',
            rail: '#3B1E12',
            card: '#3E2318',
            border: '#5C3B2D',
            text: '#EFECEC',
            muted: '#B1A5A0',
            brand: '#BF572B',
            onBrand: '#FFFFFF'
        }
    },
    {
        id: 'dusk',
        labelKey: 'dusk',
        base: 'dark',
        // 暮色黑 keeps a genuine dark workspace, tuned after the 绘世 launcher:
        // deep slate surfaces and its bright blue accent.
        fullDark: true,
        anchors: {
            page: '#1A212E',
            rail: '#212B3A',
            card: '#202635',
            border: '#2E3A4C',
            text: '#E7ECF4',
            muted: '#93A1B4',
            brand: '#3DABFF',
            onBrand: '#08111E'
        }
    }
];

// The planet keeps its own dark surfaces (rail/page/card) instead of falling
// back to the neutral grey, and its brand is a fill, so the palette pins its
// anchors rather than deriving them.
const PLANET_THEMES: ThemeDefinition[] = [
    {
        id: 'uranus',
        labelKey: 'uranus',
        base: 'dark',
        anchors: {
            page: '#112B2F',
            rail: '#17393E',
            card: '#203E42',
            border: '#355A60',
            text: '#ECEFEF',
            muted: '#A0AFB1',
            brand: '#5CD3E0',
            onBrand: '#091D20'
        }
    }
];

// Day palettes first, then the planet.
export const THEMES: ThemeDefinition[] = [...DAY_THEMES, ...PLANET_THEMES];

export const DEFAULT_THEME_ID: ThemeId = 'dusk';

/**
 * Retired palette ids and where a stored choice migrates to. Every target must
 * ship in THEMES (asserted by the contrast suite). 'gold' predates the day
 * naming, 'deepsea'/'moss' were folded in an earlier pass, 'system' was the
 * follow-OS mode, and 'sky'/'saturn'/'amber' are the 2026-12 hue simplification.
 */
export const THEME_MIGRATIONS: Record<string, ThemeId> = {
    gold: 'dusk',
    deepsea: 'dusk',
    moss: 'matcha',
    system: 'dusk',
    sky: 'dusk',
    saturn: 'sunset',
    amber: 'sunset'
};

/**
 * The stored choice used to allow 'system' (follow the OS). That option has
 * been removed together with the palette merge; readPreference in
 * ThemeContext migrates the old value to the default.
 */
export type ThemePreference = ThemeId;

/**
 * Theme tokens.
 *
 * The whole UI is painted from a handful of CSS custom properties defined in
 * index.css (`--gray-*` surfaces, `--blue-*` brand ramp, `--brand-ink`, ...).
 * A theme therefore only has to provide those values; components stay untouched.
 *
 * One colour is one theme, and one theme is one colour family. Five of the
 * six themes render as light tinted paper carrying their accent (凝霜白 is the
 * achromatic one); 暮色黑 is the single full-dark palette and the default.
 * There is no "follow the system" mode.
 *
 * The 2026-12 simplification folded three near-duplicates out of the picker:
 * 晴空蓝 into 暮色黑 (brand hue 215° vs 206°, ΔE 8 — one blue identity), and
 * 环影金 + 琥珀棕 into 落日橙 (warm family 44°/34°/18°, surface ΔE ≤ 8).
 * See THEME_MIGRATIONS for where stored choices land.
 */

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

// ---------------------------------------------------------------- colour math

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));

function parse(hex: string): [number, number, number] {
    const value = hex.replace('#', '');
    return [
        parseInt(value.slice(0, 2), 16),
        parseInt(value.slice(2, 4), 16),
        parseInt(value.slice(4, 6), 16)
    ];
}

function toHex([r, g, b]: [number, number, number]): string {
    const part = (n: number) =>
        Math.round(clamp(n / 255) * 255)
            .toString(16)
            .padStart(2, '0');
    return `#${part(r)}${part(g)}${part(b)}`;
}

/** Linear blend: t = 0 returns a, t = 1 returns b. */
export function mix(a: string, b: string, t: number): string {
    const A = parse(a),
        B = parse(b);
    return toHex([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]);
}

function toHsl(hex: string): [number, number, number] {
    const [r, g, b] = parse(hex).map((n) => n / 255);
    const max = Math.max(r, g, b),
        min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
    return [h, s, l];
}

function fromHsl(h: number, s: number, l: number): string {
    const f = (n: number) => {
        const k = (n + h * 12) % 12;
        const a = s * Math.min(l, 1 - l);
        return l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    };
    return toHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}

/** Re-lighten a colour while keeping hue and saturation. */
function withLightness(hex: string, lightness: number): string {
    const [h, s] = toHsl(hex);
    return fromHsl(h, s, clamp(lightness));
}

const triplet = (hex: string) => parse(hex).join(' ');
const alpha = (hex: string, a: number) => `rgba(${parse(hex).join(', ')}, ${a})`;

function relativeLuminance(hex: string): number {
    const channel = (value: number) => {
        const v = value / 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const [r, g, b] = parse(hex);
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: string, b: string): number {
    const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
}

/**
 * Darken a theme brand until it can carry small text on the paper workspace.
 * Bright accents (matcha, sky, sunset) are fill colours, not inks, so the
 * label and link variants have to be derived rather than reused.
 */
export function inkOnPaper(brand: string, minimum = 6.5): string {
    let candidate = brand;
    for (let step = 0; step < 24; step += 1) {
        if (contrastRatio(candidate, '#FFFFFF') >= minimum) return candidate;
        candidate = mix(candidate, '#101010', 0.1);
    }
    return candidate;
}

export interface ThemeTokens {
    [variable: string]: string;
}

/**
 * HUD dial palette for one canvas polarity. The gauges used to bake one warm
 * orange + cyan regardless of theme; now the arc rides the theme brand (deep
 * ink → bright fill on paper, brand → lightened brand on dark), the track and
 * ticks stay neutral text mixes, and the strictly achromatic theme folds the
 * whole dial to graphite. Exposed as CSS variables so the SVG updates live
 * when the theme switcher rewrites the tokens.
 */
function gaugeTokens(a: ThemeAnchors, dark: boolean, monochrome = false): ThemeTokens {
    const [, , brandL] = toHsl(a.brand);
    if (dark) {
        return {
            '--gauge-arc-a': a.brand,
            '--gauge-arc-b': withLightness(a.brand, Math.min(0.82, brandL + 0.18)),
            '--gauge-track': alpha(a.text, 0.16),
            '--gauge-tick': alpha(a.brand, 0.5),
            '--gauge-dot': withLightness(a.brand, Math.min(0.88, brandL + 0.3)),
            '--gauge-dot-glow': alpha(a.brand, 0.9),
            '--gauge-arc-glow': alpha(a.brand, 0.5)
        };
    }
    if (monochrome) {
        // Graphite, not black: the arc starts at mid charcoal and fades to silver,
        // so the dial stays achromatic without the whole ring reading as ink.
        return {
            '--gauge-arc-a': mix(a.text, '#FFFFFF', 0.3),
            '--gauge-arc-b': mix(a.text, '#FFFFFF', 0.58),
            '--gauge-track': alpha(a.text, 0.08),
            '--gauge-tick': alpha(a.text, 0.35),
            '--gauge-dot': mix(a.text, '#FFFFFF', 0.1),
            '--gauge-dot-glow': alpha(a.text, 0.45),
            '--gauge-arc-glow': alpha(a.text, 0.28)
        };
    }
    const ink = inkOnPaper(a.brand);
    return {
        '--gauge-arc-a': ink,
        '--gauge-arc-b': a.brand,
        '--gauge-track': alpha(a.text, 0.1),
        '--gauge-tick': alpha(ink, 0.45),
        '--gauge-dot': a.brand,
        '--gauge-dot-glow': alpha(a.brand, 0.9),
        '--gauge-arc-glow': alpha(a.brand, 0.45)
    };
}

/**
 * Build the complete variable set for one theme.
 *
 * `page`, `rail`, `card` and `border` come straight from the theme so the hue
 * survives on the large surfaces; only the intermediate hover steps are mixed,
 * and they keep the same perceived distance in every theme.
 */
export function buildTokens(theme: ThemeDefinition): ThemeTokens {
    const a = theme.anchors;
    const dark = theme.base === 'dark';

    const gray: Record<string, string> = {
        950: dark ? mix(a.page, '#000000', 0.35) : mix(a.page, a.text, 0.05),
        900: a.page,
        850: a.rail,
        800: a.card,
        750: dark ? mix(a.card, a.text, 0.06) : mix(a.card, a.text, 0.03),
        700: a.border,
        600: mix(a.border, a.text, dark ? 0.35 : 0.6),
        500: a.muted,
        400: mix(a.muted, a.text, 0.3),
        300: mix(a.muted, a.text, 0.62),
        200: a.text,
        100: mix(a.text, dark ? '#FFFFFF' : '#000000', dark ? 0.25 : 0.18)
    };

    // Brand ramp: 600 is the button fill, 300 is brand-coloured text on surfaces.
    const [, , brandL] = toHsl(a.brand);
    const ramp = dark
        ? {
              300: Math.min(0.86, brandL + 0.16),
              400: brandL + 0.08,
              500: brandL + 0.05,
              600: brandL,
              700: brandL - 0.1
          }
        : {
              300: Math.max(0.14, brandL - 0.22),
              400: brandL - 0.12,
              500: brandL - 0.06,
              600: brandL,
              700: brandL - 0.14
          };

    const brand: Record<string, string> = {};
    for (const [step, lightness] of Object.entries(ramp)) {
        brand[step] = withLightness(a.brand, lightness);
    }
    // Keep the anchor exact so the verified contrast holds.
    brand[600] = a.brand;

    const tokens: ThemeTokens = {
        '--on-brand': a.onBrand,
        '--brand-ink': triplet(brand[300]),
        '--brand-soft': alpha(a.brand, dark ? 0.18 : 0.12),
        '--brand-border': alpha(a.brand, dark ? 0.42 : 0.32),
        // Hover washes follow the theme instead of a hard-coded neutral, otherwise
        // they read as grey smudges on a coloured surface.
        '--wash': alpha(a.text, dark ? 0.08 : 0.05),
        '--wash-strong': alpha(a.text, dark ? 0.14 : 0.1),
        // Form outlines need 3:1 against the card, so they sit closer to the text.
        '--control-border': triplet(mix(a.card, a.text, dark ? 0.42 : 0.5))
    };

    for (const [step, value] of Object.entries(gray)) tokens[`--gray-${step}`] = triplet(value);
    for (const [step, value] of Object.entries(brand)) tokens[`--blue-${step}`] = triplet(value);

    // Purple mirrors the brand ramp: badges use it for the same emphasis.
    for (const [step, value] of Object.entries(brand)) tokens[`--purple-${step}`] = triplet(value);

    // The sidebar rail renders NavItems from these chrome tokens, but
    // --nav-active-bg/-fg were only ever set in workspaceTokens (the light canvas),
    // so on the rail the active item resolved to an empty background. Define them
    // here too: brand fill + on-brand ink, matching the fullDark canvas branch.
    tokens['--nav-active-bg'] = `rgb(${tokens['--blue-600']})`;
    tokens['--nav-active-fg'] = a.onBrand;

    Object.assign(tokens, gaugeTokens(a, dark, theme.monochrome));
    Object.assign(tokens, materialTokens(a, dark));

    return tokens;
}

/**
 * Native-material chrome tokens (the Nexus Cortex contract, kept small): each
 * translucent window band is a fill (always the rail hue, so the theme identity
 * survives) plus an alpha the user controls (see materialAlpha + the appearance
 * page slider — the CSS default below is only the no-override fallback). The
 * edge pair is the 1px top highlight that sells "glass thickness".
 */
function materialTokens(a: ThemeAnchors, dark: boolean): ThemeTokens {
    return {
        '--mat-chrome-fill': triplet(a.rail),
        // The top edge is always a LIGHT line (a glass highlight, not a shadow):
        // dark rails lighten toward the text, light rails toward the card white.
        '--mat-edge-fill': triplet(dark ? mix(a.rail, a.text, 0.28) : mix(a.rail, a.card, 0.85)),
        '--mat-edge-alpha': dark ? '0.4' : '0.9'
    };
}

/**
 * Map the persisted 0–100 opacity preference to a chrome alpha, per polarity.
 * Light chrome needs a higher floor than dark chrome: a bright wallpaper washes
 * out a pale veil much faster than a dark one. The ceilings stop short of 1 so
 * the material always keeps at least a hint of bleed (full solid = "关闭").
 */
export function materialAlpha(strength: number, dark: boolean): number {
    const s = Math.min(100, Math.max(0, Number(strength) || 0)) / 100;
    const [min, max] = dark ? [0.35, 0.95] : [0.5, 0.98];
    return Math.round((min + (max - min) * s) * 1000) / 1000;
}

export function themeById(id: ThemeId): ThemeDefinition {
    return (
        THEMES.find((theme) => theme.id === id) ||
        THEMES.find((theme) => theme.id === DEFAULT_THEME_ID) ||
        THEMES[0]
    );
}

/**
 * Surfaces for a dark palette shown on a light workspace: the hue survives at a
 * low chroma, so the page reads as tinted paper rather than a coloured slab and
 * the cards stay soft instead of glaring white.
 */
function paperAnchors(theme: ThemeDefinition): ThemeAnchors {
    const [hue] = toHsl(theme.anchors.brand);
    return {
        page: fromHsl(hue, 0.16, 0.93),
        // Inset strips (tab tracks, table headers) sit one step below the page.
        // Kept only lightly tinted so brand-coloured links and muted text still
        // clear AA on top of them (a heavily saturated surface shares the accent's
        // hue and collapses the contrast).
        rail: fromHsl(hue, 0.16, 0.85),
        card: fromHsl(hue, 0.1, 0.985),
        border: fromHsl(hue, 0.2, 0.87),
        text: fromHsl(hue, 0.14, 0.13),
        muted: fromHsl(hue, 0.1, 0.39),
        brand: theme.anchors.brand,
        onBrand: theme.anchors.onBrand
    };
}

/**
 * Everything the light workspace needs: calm tinted surfaces plus the palette's
 * accent for buttons, selection and focus. Bright accents are fills, so their
 * label variant is derived until it reads on paper.
 *
 */
export function workspaceTokens(theme: ThemeDefinition): ThemeTokens {
    if (theme.fullDark) {
        // 暮色黑 paints its own dark surfaces; only the rail selection needs a pair.
        const tokens = buildTokens(theme);
        tokens['--nav-active-bg'] = `rgb(${tokens['--blue-600']})`;
        tokens['--nav-active-fg'] = theme.anchors.onBrand;
        return tokens;
    }

    const definition: ThemeDefinition =
        theme.base === 'light' ? theme : { ...theme, base: 'light', anchors: paperAnchors(theme) };
    const tokens = buildTokens(definition);
    const ink = triplet(inkOnPaper(theme.anchors.brand));
    tokens['--blue-300'] = ink;
    tokens['--blue-400'] = ink;
    tokens['--brand-ink'] = ink;
    // A deep accent pill with a paper label: on the pale rail a bright fill would
    // disappear, the ink does not.
    tokens['--nav-active-bg'] = `rgb(${ink})`;
    tokens['--nav-active-fg'] = `rgb(${tokens['--gray-800']})`;
    return tokens;
}

/** Bundled hero artwork per theme. */
export function bannerFor(id: ThemeId): string {
    return `./banners/${id}.webp`;
}

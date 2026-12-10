/**
 * Theme tokens.
 *
 * The whole UI is painted from a handful of CSS custom properties defined in
 * index.css (`--gray-*` surfaces, `--blue-*` brand ramp, `--brand-ink`, ...).
 * A theme therefore only has to provide those values; components stay untouched.
 *
 * One colour is one theme. Five of the six themes are dark so the colour can own
 * the large surfaces (page, rail, cards); 凝霜白 is the single light option, a
 * warm paper that keeps the launcher readable in a bright room. Every theme pins
 * its own anchor colours instead of deriving them from a neutral grey, which is
 * what makes the interface read as "green" or "rust" rather than "grey with a
 * coloured button".
 */

export type ThemeMode = 'dark' | 'light';
export type ThemeId = 'elegantWhite' | 'matcha' | 'sky' | 'plum' | 'dusk' | 'sunset';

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
export const THEMES: ThemeDefinition[] = [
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
    id: 'sky',
    labelKey: 'sky',
    base: 'dark',
    anchors: {
      page: '#0C1929',
      rail: '#122238',
      card: '#18293E',
      border: '#2D425C',
      text: '#ECEDEF',
      muted: '#A0A7B1',
      brand: '#6AA9FF',
      onBrand: '#08111F'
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
    anchors: {
      page: '#2A140B',
      rail: '#391C11',
      card: '#3E2318',
      border: '#5C3B2D',
      text: '#EFEDEC',
      muted: '#B1A5A0',
      brand: '#F2703A',
      onBrand: '#220D04'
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

export const DEFAULT_THEME_ID: ThemeId = 'dusk';

/**
 * What the appearance page stores: an explicit palette, or the instruction to
 * follow the operating system.
 */
export type ThemePreference = ThemeId | 'system';

/** Palettes the system setting maps to, so a light OS never gets a dark page. */
export const SYSTEM_DARK_THEME: ThemeId = 'dusk';
export const SYSTEM_LIGHT_THEME: ThemeId = 'elegantWhite';

export function resolveThemePreference(preference: ThemePreference, systemPrefersDark: boolean): ThemeId {
    if (preference !== 'system') return preference;
    return systemPrefersDark ? SYSTEM_DARK_THEME : SYSTEM_LIGHT_THEME;
}

// ---------------------------------------------------------------- colour math

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));

function parse(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

function toHex([r, g, b]: [number, number, number]): string {
  const part = (n: number) => Math.round(clamp(n / 255) * 255).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

/** Linear blend: t = 0 returns a, t = 1 returns b. */
export function mix(a: string, b: string, t: number): string {
  const A = parse(a), B = parse(b);
  return toHex([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]);
}

function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = parse(hex).map(n => n / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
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
    ? { 300: Math.min(0.86, brandL + 0.16), 400: brandL + 0.08, 500: brandL + 0.05, 600: brandL, 700: brandL - 0.1 }
    : { 300: Math.max(0.14, brandL - 0.22), 400: brandL - 0.12, 500: brandL - 0.06, 600: brandL, 700: brandL - 0.14 };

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

  return tokens;
}

export function themeById(id: ThemeId): ThemeDefinition {
  return THEMES.find(theme => theme.id === id) || THEMES.find(theme => theme.id === DEFAULT_THEME_ID) || THEMES[0];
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

  const definition: ThemeDefinition = theme.base === 'light'
    ? theme
    : { ...theme, base: 'light', anchors: paperAnchors(theme) };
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
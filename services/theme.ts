/**
 * Theme tokens.
 *
 * The whole UI is painted from a handful of CSS custom properties defined in
 * index.css (`--gray-*` surfaces, `--blue-*` brand ramp, `--brand-ink`, ...).
 * A theme therefore only has to provide those values; components stay untouched.
 *
 * Each theme anchors six colours per mode and the rest of the ramp is derived
 * from them, so five themes stay consistent instead of drifting apart.
 */

export type ThemeMode = 'dark' | 'light';
export type ThemeId = 'elegantWhite' | 'matcha' | 'sky' | 'plum' | 'gold';

export interface ThemeAnchors {
  page: string;
  card: string;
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
  dark: ThemeAnchors;
  light: ThemeAnchors;
}

export const THEMES: ThemeDefinition[] = [
  {
    id: 'elegantWhite',
    labelKey: 'elegantWhite',
    dark: { page: '#121013', card: '#1C191D', border: '#2E2A31', text: '#F1EDEA', muted: '#A79E98', brand: '#E9E3DC', onBrand: '#17130F' },
    light: { page: '#F7F5F2', card: '#FFFFFF', border: '#DED8D0', text: '#241F1B', muted: '#6E6459', brand: '#23201D', onBrand: '#FFFFFF' }
  },
  {
    id: 'matcha',
    labelKey: 'matcha',
    dark: { page: '#10150C', card: '#1A2015', border: '#2B3422', text: '#EDF2E6', muted: '#A2AC93', brand: '#8FBF5A', onBrand: '#141A0D' },
    light: { page: '#F4F7EF', card: '#FFFFFF', border: '#D8E1CA', text: '#1F2418', muted: '#67705A', brand: '#4F7A2A', onBrand: '#FFFFFF' }
  },
  {
    id: 'sky',
    labelKey: 'sky',
    dark: { page: '#0C1119', card: '#151B25', border: '#28323F', text: '#E9EFF8', muted: '#98A4B5', brand: '#6AA9FF', onBrand: '#0B1220' },
    light: { page: '#F3F6FB', card: '#FFFFFF', border: '#D5DEEB', text: '#151B24', muted: '#5D6879', brand: '#1E63C8', onBrand: '#FFFFFF' }
  },
  {
    id: 'plum',
    labelKey: 'plum',
    dark: { page: '#120D11', card: '#1C151A', border: '#2F242C', text: '#F2E9ED', muted: '#A8939D', brand: '#B24A6E', onBrand: '#FFFFFF' },
    light: { page: '#FAF4F5', card: '#FFFFFF', border: '#E3D3D8', text: '#241A1E', muted: '#6F5B62', brand: '#7A3350', onBrand: '#FFFFFF' }
  },
  {
    id: 'gold',
    labelKey: 'gold',
    dark: { page: '#130F09', card: '#1D1810', border: '#322A1B', text: '#F5EEE1', muted: '#B0A28A', brand: '#D9A441', onBrand: '#1A1206' },
    light: { page: '#FAF6EE', card: '#FFFFFF', border: '#E3D8C0', text: '#231D12', muted: '#6E6349', brand: '#96631A', onBrand: '#FFFFFF' }
  }
];

export const DEFAULT_THEME: Record<ThemeMode, ThemeId> = { dark: 'plum', light: 'elegantWhite' };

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
const rgb = (hex: string) => `rgb(${parse(hex).join(' ')})`;
const alpha = (hex: string, a: number) => `rgba(${parse(hex).join(' ')}, ${a})`;

export interface ThemeTokens {
  [variable: string]: string;
}

/**
 * Build the complete variable set for one theme + mode. Surfaces are mixed
 * between the page colour and the text colour so every theme keeps the same
 * perceived elevation steps, whatever its hue.
 */
export function buildTokens(theme: ThemeDefinition, mode: ThemeMode): ThemeTokens {
  const a = theme[mode];
  const dark = mode === 'dark';
  const toward = (base: string, target: string, t: number) => mix(base, target, t);

  const page = a.page;
  const card = a.card;
  const border = a.border;
  const text = a.text;
  const muted = a.muted;

  // Surfaces: page → card are the only "real" colours; the rest interpolate.
  const inset = dark ? toward(page, text, 0.045) : toward(page, text, 0.025);
  const raised = dark ? toward(card, text, 0.06) : toward(card, text, 0.03);
  const sunken = dark ? toward(page, '#000000', 0.25) : toward(page, text, 0.05);

  const gray: Record<string, string> = {
    950: sunken,
    900: page,
    850: inset,
    800: card,
    750: raised,
    700: border,
    600: toward(border, text, 0.35),
    500: muted,
    400: toward(muted, text, 0.28),
    300: toward(muted, text, 0.62),
    200: text,
    100: toward(text, dark ? '#FFFFFF' : '#000000', dark ? 0.25 : 0.18)
  };

  // Brand ramp: 600 is the button fill, 300 is brand text on surfaces.
  const [brandHue, brandSat, brandL] = toHsl(a.brand);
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
    '--brand-border': alpha(a.brand, dark ? 0.42 : 0.32)
  };

  for (const [step, value] of Object.entries(gray)) tokens[`--gray-${step}`] = triplet(value);
  for (const [step, value] of Object.entries(brand)) tokens[`--blue-${step}`] = triplet(value);

  // Purple mirrors the brand ramp: badges use it for the same emphasis.
  for (const [step, value] of Object.entries(brand)) tokens[`--purple-${step}`] = triplet(value);

  return tokens;
}

export function themeById(id: ThemeId): ThemeDefinition {
  return THEMES.find(theme => theme.id === id) || THEMES[3];
}

/** Bundled hero artwork per theme; both modes share it and differ by overlay. */
export function bannerFor(id: ThemeId): string {
  return `./banners/${id}.webp`;
}
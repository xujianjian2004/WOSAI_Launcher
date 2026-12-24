// Explicit .ts extension so plain `node --test` can load this module directly.
import { THEMES } from './theme.ts';
import type { ThemeId } from './theme.ts';

/**
 * One palette as a visual swatch: shared by the Appearance page cards and the
 * Dashboard quick strip, so a theme never looks different in the two places.
 */
export interface ThemeSwatch {
    id: ThemeId;
    labelKey: string;
    /** CSS background for the swatch itself. */
    swatch: string;
    /** 'r g b' triple used for the selected card border. */
    chip: string;
    /** 'r g b' ink drawn on top of `chip`. */
    chipInk: string;
    /** 'r g b' ring used by the quick strip (may differ from `chip`). */
    ring: string;
}

/** '#rrggbb' → 'r g b' so swatch colours keep one format with the token triplets. */
const toTriple = (hex: string) => {
    const m = hex.replace('#', '');
    return `${parseInt(m.slice(0, 2), 16)} ${parseInt(m.slice(2, 4), 16)} ${parseInt(m.slice(4, 6), 16)}`;
};

/**
 * Two palettes whose swatch needs an override: 凝霜白 shows a neutral paper
 * gradient (its brand anchor is the dark ink, which reads as a "black theme",
 * while a flat warm white reads as a blank smudge), and 暮色黑 shows its
 * near-black body (its brand anchor is blue, which misrepresents a neutral
 * slate theme). Everything else keeps the brand colour as the swatch.
 */
const SWATCH_OVERRIDES: Partial<Record<ThemeId, { swatch: string; chip: string; chipInk: string }>> = {
    elegantWhite: {
        swatch: 'linear-gradient(135deg, #ffffff 0%, #f5f5f5 55%, #d9d9d9 100%)',
        chip: '17 17 17',
        chipInk: '251 247 242'
    },
    dusk: { swatch: '#1a212e', chip: '26 33 46', chipInk: '245 247 250' }
};

export const THEME_SWATCHES: ThemeSwatch[] = THEMES.map((theme) => {
    const override = SWATCH_OVERRIDES[theme.id];
    const brand = toTriple(theme.anchors.brand);
    const chip = override?.chip ?? brand;
    return {
        id: theme.id,
        labelKey: theme.labelKey,
        swatch: override?.swatch ?? theme.anchors.brand,
        chip,
        chipInk: override?.chipInk ?? toTriple(theme.anchors.onBrand),
        // 暮色黑 is the one full-dark palette: the pill underneath it is dark,
        // so its slate chip ring would vanish. Use its bright blue brand instead.
        ring: theme.id === 'dusk' ? brand : chip
    };
});

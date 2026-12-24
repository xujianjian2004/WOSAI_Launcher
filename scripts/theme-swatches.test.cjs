const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { THEMES } = require('../services/theme.ts');
const { THEME_SWATCHES } = require('../services/themeSwatches.ts');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const triple = (value) => value.trim().split(/\s+/).map(Number);
const hexTriple = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ');

test('one swatch per palette, in the same order as the theme list', () => {
    assert.deepStrictEqual(
        THEME_SWATCHES.map((swatch) => swatch.id),
        THEMES.map((theme) => theme.id)
    );
});

test('every swatch colour is a valid r g b triple', () => {
    for (const swatch of THEME_SWATCHES) {
        for (const field of ['chip', 'chipInk', 'ring']) {
            const parts = triple(swatch[field]);
            assert.strictEqual(parts.length, 3, `${swatch.id}.${field}`);
            for (const channel of parts) {
                assert.ok(
                    Number.isInteger(channel) && channel >= 0 && channel <= 255,
                    `${swatch.id}.${field}: ${swatch[field]}`
                );
            }
        }
        assert.ok(swatch.swatch.length > 0, `${swatch.id}.swatch`);
    }
});

test('the two palette overrides stay in place', () => {
    const white = THEME_SWATCHES.find((swatch) => swatch.id === 'elegantWhite');
    const dusk = THEME_SWATCHES.find((swatch) => swatch.id === 'dusk');
    assert.ok(white && white.swatch.startsWith('linear-gradient('), '凝霜白 keeps its paper gradient swatch');
    assert.strictEqual(dusk && dusk.swatch, '#1a212e', '暮色黑 keeps its slate body swatch');
    assert.strictEqual(dusk && dusk.chip, '26 33 46');
});

test('dusk ring uses its bright brand so it survives the dark pill', () => {
    const dusk = THEMES.find((theme) => theme.id === 'dusk');
    const swatch = THEME_SWATCHES.find((item) => item.id === 'dusk');
    assert.strictEqual(swatch.ring, hexTriple(dusk.anchors.brand));
    assert.notStrictEqual(swatch.ring, swatch.chip);
});

test('every swatch label resolves in all three locales', () => {
    for (const lang of ['zh', 'zh-TW', 'en']) {
        const themes = JSON.parse(read(`i18n/${lang}/settings.json`)).themes;
        for (const swatch of THEME_SWATCHES) {
            assert.ok(themes[swatch.labelKey], `${lang}: themes.${swatch.labelKey} is missing`);
        }
    }
});

test('quick strip classes used by the component exist in the stylesheet', () => {
    const css = read('styles/components.css');
    const tsx = read('components/ThemeQuickSwitch.tsx');
    const classes = new Set(tsx.match(/theme-quick-[a-z-]+/g) || []);
    assert.ok(classes.size >= 4, `expected the strip classes, saw ${[...classes].join(', ')}`);
    for (const name of classes) {
        assert.ok(css.includes(`.${name}`), `.${name} is not defined in styles/components.css`);
    }
});

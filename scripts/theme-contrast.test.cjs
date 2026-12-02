const test = require('node:test');
const assert = require('node:assert');
const { THEMES, buildTokens, DEFAULT_THEME_ID, bannerFor } = require('../services/theme.ts');

const rgb = value => value.trim().split(/\s+/).map(Number);
const lum = ([r, g, b]) => {
  const channel = v => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};
const contrast = (a, b) => {
  const [light, dark] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};
const chroma = ([r, g, b]) => (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
const distance = (a, b) => Math.sqrt(a.reduce((sum, value, i) => sum + Math.pow(value - b[i], 2), 0));
const tokens = theme => buildTokens(theme);
const pick = (theme, key) => rgb(tokens(theme)[key]);

test('six themes ship, five of them dark', () => {
  assert.strictEqual(THEMES.length, 6);
  const light = THEMES.filter(theme => theme.base === 'light');
  assert.deepStrictEqual(light.map(theme => theme.id), ['elegantWhite']);
  assert.ok(THEMES.some(theme => theme.id === DEFAULT_THEME_ID));
});

test('every theme keeps its text readable on page and card', () => {
  for (const theme of THEMES) {
    const page = pick(theme, '--gray-900');
    const card = pick(theme, '--gray-800');
    const text = pick(theme, '--gray-200');
    const muted = pick(theme, '--gray-500');

    assert.ok(contrast(text, page) >= 7, `${theme.id}: body on page`);
    assert.ok(contrast(text, card) >= 7, `${theme.id}: body on card`);
    assert.ok(contrast(muted, card) >= 4.5, `${theme.id}: muted on card`);
  }
});

test('brand fills and brand-coloured text meet AA', () => {
  for (const theme of THEMES) {
    const card = pick(theme, '--gray-800');
    const brand = pick(theme, '--blue-600');
    const brandText = pick(theme, '--blue-300');
    const onBrand = pick(theme, '--gray-900') && theme.anchors.onBrand;

    const ink = [1, 3, 5].map(index => parseInt(onBrand.slice(index, index + 2), 16));
    assert.ok(contrast(brand, ink) >= 4.5, `${theme.id}: button label`);
    assert.ok(contrast(brandText, card) >= 4.5, `${theme.id}: brand text on card`);
  }
});

test('surfaces keep a usable ladder and visible outlines', () => {
  for (const theme of THEMES) {
    const page = pick(theme, '--gray-900');
    const rail = pick(theme, '--gray-850');
    const card = pick(theme, '--gray-800');
    const border = pick(theme, '--gray-700');
    const control = rgb(tokens(theme)['--control-border']);
    const dark = theme.base === 'dark';

    assert.ok(contrast(border, card) >= 1.25, `${theme.id}: hairline against card`);
    assert.ok(contrast(control, card) >= 3, `${theme.id}: control outline`);
    assert.ok(contrast(page, card) >= 1.08, `${theme.id}: card must separate from page`);

    // The rail sits between page and card in the elevation ladder: on dark
    // themes it is lighter than the page and darker than the card; on the light
    // paper theme the order flips, with the card as the brightest surface.
    const railLum = lum(rail);
    assert.ok(dark
      ? railLum > lum(page) && railLum < lum(card)
      : railLum < lum(page) && lum(page) < lum(card), `${theme.id}: rail between page and card`);
  }
});

test('colour owns the surfaces instead of hiding in accents', () => {
  for (const theme of THEMES.filter(item => item.base === 'dark')) {
    const page = pick(theme, '--gray-900');
    const card = pick(theme, '--gray-800');
    assert.ok(chroma(page) >= 0.045, `${theme.id}: page carries a hue (${(chroma(page) * 100).toFixed(1)}%)`);
    assert.ok(chroma(card) >= 0.04, `${theme.id}: card carries a hue (${(chroma(card) * 100).toFixed(1)}%)`);
  }
  const paper = THEMES.find(theme => theme.id === 'elegantWhite');
  assert.ok(chroma(pick(paper, '--gray-900')) <= 0.045, '优雅白 stays a paper neutral');
});

test('gold and sunset stay far enough apart', () => {
  const gold = THEMES.find(theme => theme.id === 'gold');
  const sunset = THEMES.find(theme => theme.id === 'sunset');

  assert.ok(distance(pick(gold, '--gray-900'), pick(sunset, '--gray-900')) >= 12, 'page tint differs');
  assert.ok(distance(pick(gold, '--gray-800'), pick(sunset, '--gray-800')) >= 16, 'card tint differs');
  assert.ok(distance(pick(gold, '--blue-600'), pick(sunset, '--blue-600')) >= 40, 'brand hue differs');
  assert.ok(chroma(pick(sunset, '--gray-900')) > chroma(pick(gold, '--gray-900')) * 1.6, 'sunset is the more saturated of the two');
});

test('each theme points at its own banner', () => {
  for (const theme of THEMES) {
    assert.strictEqual(bannerFor(theme.id), `./banners/${theme.id}.webp`);
  }
});
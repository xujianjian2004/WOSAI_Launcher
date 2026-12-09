const test = require('node:test');
const assert = require('node:assert');
const { THEMES, buildTokens, workspaceTokens, DEFAULT_THEME_ID, bannerFor, resolveThemePreference, SYSTEM_DARK_THEME, SYSTEM_LIGHT_THEME } = require('../services/theme.ts');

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
const hexRgb = hex => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
const tokens = theme => buildTokens(theme);
const pick = (theme, key) => rgb(tokens(theme)[key]);

test('six themes ship, five of them dark', () => {
  assert.strictEqual(THEMES.length, 6);
  const light = THEMES.filter(theme => theme.base === 'light');
  assert.deepStrictEqual(light.map(theme => theme.id), ['elegantWhite']);
  assert.ok(THEMES.some(theme => theme.id === DEFAULT_THEME_ID));
});

test('the first launch lands on 暮色黑', () => {
  assert.strictEqual(DEFAULT_THEME_ID, 'dusk');
});

test('following the system picks a dark or a light palette', () => {
  assert.strictEqual(resolveThemePreference('system', true), SYSTEM_DARK_THEME);
  assert.strictEqual(resolveThemePreference('system', false), SYSTEM_LIGHT_THEME);
  assert.strictEqual(THEMES.find(theme => theme.id === SYSTEM_DARK_THEME).base, 'dark');
  assert.strictEqual(THEMES.find(theme => theme.id === SYSTEM_LIGHT_THEME).base, 'light');
});

test('an explicit palette ignores the system setting', () => {
  for (const theme of THEMES) {
    assert.strictEqual(resolveThemePreference(theme.id, true), theme.id);
    assert.strictEqual(resolveThemePreference(theme.id, false), theme.id);
  }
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

// The light paper workspace is a separate rendering (workspaceTokens + the
// .ui-canvas:not(.is-dark) overrides), so the dark checks above never covered
// it. Validate the roles that actually ship as text on tinted paper.
test('light paper workspaces keep primary, secondary and muted text readable', () => {
  for (const theme of THEMES.filter(item => !item.fullDark)) {
    const tokens = workspaceTokens(theme);
    const page = rgb(tokens['--gray-900']);
    const card = rgb(tokens['--gray-800']);
    const inset = rgb(tokens['--gray-850']);
    const primary = rgb(tokens['--gray-200']);
    const secondary = rgb(tokens['--gray-400']);
    const muted = rgb(tokens['--gray-500']);
    const brandInk = rgb(tokens['--brand-ink']);

    assert.ok(contrast(primary, card) >= 7, `${theme.id}: primary on card`);
    assert.ok(contrast(primary, page) >= 7, `${theme.id}: primary on page`);
    assert.ok(contrast(secondary, card) >= 4.5, `${theme.id}: secondary on card`);
    assert.ok(contrast(secondary, inset) >= 4.5, `${theme.id}: secondary on inset`);
    assert.ok(contrast(muted, card) >= 4.5, `${theme.id}: muted on card`);
    assert.ok(contrast(muted, page) >= 4.5, `${theme.id}: muted on page`);
    // Links sit on the inset table surface too, so the derived brand ink must
    // clear AA there, not just on the near-white card.
    assert.ok(contrast(brandInk, card) >= 4.5, `${theme.id}: link on card`);
    assert.ok(contrast(brandInk, inset) >= 4.5, `${theme.id}: link on inset`);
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

test('surfaces keep a usable separation and visible outlines', () => {
  for (const theme of THEMES) {
    const page = pick(theme, '--gray-900');
    const card = pick(theme, '--gray-800');
    const border = pick(theme, '--gray-700');
    const control = rgb(tokens(theme)['--control-border']);

    assert.ok(contrast(border, card) >= 1.25, `${theme.id}: hairline against card`);
    assert.ok(contrast(control, card) >= 3, `${theme.id}: control outline`);

    // A card can sit on a lighter page, a darker page, or 鈥?in the monochrome
    // theme 鈥?on the same white, where the hairline does the separating.
    const byTone = contrast(page, card);
    const byOutline = contrast(border, card);
    assert.ok(Math.max(byTone, byOutline) >= 1.2, `${theme.id}: card must read against the page`);
  }
});

test('colour owns the surfaces instead of hiding in accents', () => {
  // Monochrome palettes (浼橀泤鐧? 鏆壊榛? are meant to stay neutral.
  for (const theme of THEMES.filter(item => item.base === 'dark' && !item.monochrome)) {
    const page = pick(theme, '--gray-900');
    const card = pick(theme, '--gray-800');
    assert.ok(chroma(page) >= 0.045, `${theme.id}: page carries a hue (${(chroma(page) * 100).toFixed(1)}%)`);
    assert.ok(chroma(card) >= 0.04, `${theme.id}: card carries a hue (${(chroma(card) * 100).toFixed(1)}%)`);
  }
  const paper = THEMES.find(theme => theme.id === 'elegantWhite');
  assert.ok(chroma(pick(paper, '--gray-900')) <= 0.045, 'the frost-white theme stays a paper neutral');
});

test('dusk is a genuine dark palette', () => {
  const dusk = THEMES.find(theme => theme.id === 'dusk');
  const paper = THEMES.find(theme => theme.id === 'elegantWhite');

  assert.ok(dusk.fullDark, 'dusk keeps its own dark surfaces');
  const page = pick(dusk, '--gray-900');
  assert.ok((page[0] + page[1] + page[2]) / 3 <= 60, 'page stays deep');
  assert.ok(contrast(pick(dusk, '--gray-200'), page) >= 7, 'ink reads on the page');
  assert.ok(contrast(pick(dusk, '--gray-500'), pick(dusk, '--gray-800')) >= 4.5, 'muted reads on cards');
  assert.ok(contrast(pick(dusk, '--blue-600'), hexRgb(dusk.anchors.onBrand)) >= 4.5, 'button label on accent');
  assert.ok(distance(pick(dusk, '--blue-600'), pick(paper, '--blue-600')) >= 25, 'accent differs from the paper theme');
});

// The title bar and the rail render outside .ui-canvas and carry the theme's
// real palette (buildTokens), so the bright title ink must read on the rail.
test('chrome title ink reads on the rail in every theme', () => {
  for (const theme of THEMES) {
    const rail = pick(theme, '--gray-850');
    const titleInk = pick(theme, '--gray-100');
    assert.ok(contrast(titleInk, rail) >= 4.5, `${theme.id}: chrome title on rail`);
  }
});

test('each theme points at its own banner', () => {
  for (const theme of THEMES) {
    assert.strictEqual(bannerFor(theme.id), `./banners/${theme.id}.webp`);
  }
});
'use strict';

// The launcher repaints the workspace at runtime: the theme switcher writes the
// palette tokens on <html> and on the canvas element, and the canvas swaps in
// the paper palette for the light workspaces.
//
// Tailwind 3 compiled `bg-gray-800` to `rgb(var(--gray-800))`, so the value was
// substituted on the element and the canvas override reached every card.
// Tailwind 4 compiles it to `var(--color-gray-800)`, and a custom property
// resolves its own var() references where it is *declared* — `:root` — so the
// canvas override never reached the cards and the workspace ended up with the
// dark theme palette on a pale canvas.
//
// `@theme inline` puts the value back into the utility, which restores the
// per-element substitution. These checks keep it that way.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', 'index.css'), 'utf8');

test('the theme block is inline so tokens resolve per element', () => {
  assert.ok(/@theme inline\s*\{/.test(css), 'index.css must use "@theme inline"');
  assert.ok(!/@theme\s*\{/.test(css), 'a plain "@theme" block freezes the tokens at :root');
});

test('every palette colour still points at a runtime token', () => {
  const block = css.slice(css.indexOf('@theme inline'), css.indexOf('\n}', css.indexOf('@theme inline')));
  const colours = [...block.matchAll(/--color-[a-z0-9-]+:\s*([^;]+);/gi)].map(m => m[1].trim());
  assert.ok(colours.length > 40, `expected the whole palette in the theme block, found ${colours.length}`);
  for (const value of colours) {
    assert.ok(value.includes('var(--'), `colour "${value}" is baked in instead of following the theme`);
  }
});

test('no rule reads a theme colour through the frozen root variable', () => {
  // var(--color-*) inside a rule would resolve on :root and ignore the canvas.
  const offenders = [...css.matchAll(/([^{}]+)\{([^}]*var\(--color-[a-z0-9-]+\)[^}]*)\}/gi)]
    .map(m => m[0].replace(/\s+/g, ' ').trim());
  assert.deepEqual(offenders, [], 'these rules would resolve the palette at :root');
});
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

const root = path.join(__dirname, '..');
// index.css is the entry (Tailwind import, source globs, @theme); the token,
// base, component and animation rules live in ./styles/*.css. Read the whole
// stylesheet so the checks below still cover every rule.
const css = [
    'index.css',
    ...fs
        .readdirSync(path.join(root, 'styles'))
        .filter((f) => f.endsWith('.css'))
        .sort()
        .map((f) => path.join('styles', f))
]
    .map((rel) => fs.readFileSync(path.join(root, rel), 'utf8'))
    .join('\n');

test('the theme block is inline so tokens resolve per element', () => {
    assert.ok(/@theme inline\s*\{/.test(css), 'index.css must use "@theme inline"');
    assert.ok(!/@theme\s*\{/.test(css), 'a plain "@theme" block freezes the tokens at :root');
});

test('every palette colour still points at a runtime token', () => {
    const block = css.slice(css.indexOf('@theme inline'), css.indexOf('\n}', css.indexOf('@theme inline')));
    const colours = [...block.matchAll(/--color-[a-z0-9-]+:\s*([^;]+);/gi)].map((m) => m[1].trim());
    assert.ok(colours.length > 40, `expected the whole palette in the theme block, found ${colours.length}`);
    for (const value of colours) {
        assert.ok(value.includes('var(--'), `colour "${value}" is baked in instead of following the theme`);
    }
});

test('no rule reads a theme colour through the frozen root variable', () => {
    // var(--color-*) inside a rule would resolve on :root and ignore the canvas.
    const offenders = [...css.matchAll(/([^{}]+)\{([^}]*var\(--color-[a-z0-9-]+\)[^}]*)\}/gi)].map((m) =>
        m[0].replace(/\s+/g, ' ').trim()
    );
    assert.deepEqual(offenders, [], 'these rules would resolve the palette at :root');
});

test('every status* utility used in the UI maps to a defined colour token', () => {
    // A typo like text-statusOk (the family is statusSuccess/Warning/Danger/Info)
    // compiles to nothing: the text silently inherits the muted colour instead of
    // reading as success. Catch those at test time, not by screenshot.
    const defined = new Set([...css.matchAll(/--color-(status[A-Za-z0-9]+):/g)].map((m) => m[1]));
    assert.ok(defined.size >= 16, `expected the full status family, found ${defined.size}`);
    const dir = path.join(__dirname, '..');
    const files = [
        'App.tsx',
        ...fs
            .readdirSync(path.join(dir, 'components'))
            .filter((f) => /\.tsx$/.test(f))
            .map((f) => path.join('components', f))
    ];
    const offenders = [];
    for (const file of files) {
        const src = fs.readFileSync(path.join(dir, file), 'utf8');
        for (const m of src.matchAll(
            /(?:text|bg|border|ring|fill|from|to|via|outline|divide)-(status[A-Za-z0-9]+)/g
        )) {
            if (!defined.has(m[1])) offenders.push(`${file}: ${m[0]}`);
        }
    }
    assert.deepEqual(offenders, [], 'these status classes have no --color-* definition');
});

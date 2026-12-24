'use strict';
// The renderer table (services/launchPreset.ts) and the spawn mapping
// (electron/launch-args.cjs) must agree: same enum key ORDER (argv order) and
// same switch-key → flag-text mapping. Both sides are plain-text sources, so a
// source-level cross-check is the cheapest contract that survives refactors.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const cjs = fs.readFileSync(path.join(root, 'electron', 'launch-args.cjs'), 'utf8');
const ts = fs.readFileSync(path.join(root, 'services', 'launchPreset.ts'), 'utf8');

test('enum key order matches between spawn mapping and UI table', () => {
    const backend = (cjs.match(/const ENUM_KEYS = \[([^\]]+)\]/)[1].match(/'[^']+'/g) || []).map((s) =>
        s.slice(1, -1)
    );
    const tableSection = ts.slice(
        ts.indexOf('export const ENUM_GROUPS'),
        ts.indexOf('export const FLAG_GROUPS')
    );
    const frontend = [...tableSection.matchAll(/key: '([a-zA-Z]+)',\s*labelKey/g)].map((m) => m[1]);
    assert.deepStrictEqual(frontend, backend);
});

test('switch key → flag text matches on both sides', () => {
    const backendSection = cjs.slice(
        cjs.indexOf('const FLAG_KEYS'),
        cjs.indexOf('];', cjs.indexOf('const FLAG_KEYS'))
    );
    const backend = {};
    for (const m of backendSection.matchAll(/\['([a-zA-Z]+)', '([^']*)'\]/g)) backend[m[1]] = m[2];

    const tableSection = ts.slice(ts.indexOf('export const FLAG_GROUPS'));
    const frontend = {};
    for (const m of tableSection.matchAll(/key: '([a-zA-Z]+)',[\s\S]*?flag: '([^']*)'/g))
        frontend[m[1]] = m[2];

    // Env-side switches (offline) carry no flag text on either side.
    assert.equal(backend.offline, undefined);
    assert.equal(frontend.offline, '');
    for (const key of Object.keys(backend)) {
        assert.equal(frontend[key], backend[key], `flag mismatch for ${key}`);
    }
    assert.deepStrictEqual(
        Object.keys(frontend)
            .filter((k) => k !== 'offline')
            .sort(),
        Object.keys(backend).sort()
    );
});

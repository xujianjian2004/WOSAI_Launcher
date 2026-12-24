'use strict';

// The GPL text, the install guide and the third-party notices have to travel
// with the binaries: a release without them does not comply with the licence
// it is published under.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const pkg = JSON.parse(read('package.json'));

test('every release file exists and is not empty', () => {
    const extras = [
        ...(pkg.build.extraFiles || []),
        { from: 'LICENSE', to: 'LICENSE' },
        { from: 'NOTICE.md', to: 'NOTICE.md' },
        { from: 'INSTALL.txt', to: 'INSTALL.txt' },
        { from: 'LICENSE.electron.txt', to: 'LICENSE.electron.txt' }
    ];
    for (const entry of extras) {
        const source = path.join(root, entry.from);
        assert.ok(fs.existsSync(source), `Missing release file: ${entry.from}`);
        assert.ok(fs.statSync(source).size > 0, `Empty release file: ${entry.from}`);
    }
});

test('the shipped licence is the GPL v3 text', () => {
    const license = read('LICENSE');
    assert.ok(license.includes('GNU GENERAL PUBLIC LICENSE'));
    assert.ok(license.includes('Version 3'));
});

test('the install guide points at the ComfyUI install root', () => {
    assert.ok(/ComfyUI/.test(read('INSTALL.txt')));
});

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const banner = require('../electron/banner-service.cjs');

// A tiny but real 1x1 PNG so the magic-byte sniff accepts the file.
const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
);

function tmpDir(name) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `wosai-banner-${name}-`));
    test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

test('readForCrop returns a data URL for a valid image without installing it', () => {
    const dir = tmpDir('read');
    const src = path.join(dir, 'shot.png');
    fs.writeFileSync(src, PNG);
    const res = banner.readForCrop(src);
    assert.strictEqual(res.ok, true);
    assert.ok(res.dataUrl.startsWith('data:image/png;base64,'));
    // The whole point: nothing was written next to a config.
    assert.strictEqual(banner.getCustom(dir).dataUrl, '');
});

test('readForCrop rejects bad extension, non-image and missing files', () => {
    const dir = tmpDir('read-bad');
    assert.strictEqual(banner.readForCrop(null).ok, false);
    assert.strictEqual(banner.readForCrop(path.join(dir, 'a.txt')).ok, false);
    const fake = path.join(dir, 'b.png');
    fs.writeFileSync(fake, 'not really a png');
    assert.strictEqual(banner.readForCrop(fake).ok, false);
});

test('setCustomData installs a cropped data URL and reads it back', () => {
    const dir = tmpDir('set');
    const dataUrl = `data:image/png;base64,${PNG.toString('base64')}`;
    const res = banner.setCustomData(dir, dataUrl);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.dataUrl, dataUrl);
    assert.strictEqual(banner.getCustom(dir).dataUrl, dataUrl);
});

test('setCustomData rejects malformed, empty and oversized payloads', () => {
    const dir = tmpDir('set-bad');
    assert.strictEqual(banner.setCustomData(dir, 'http://evil/x.png').ok, false);
    assert.strictEqual(banner.setCustomData(dir, 'data:image/svg+xml;base64,AAAA').ok, false);
    assert.strictEqual(banner.setCustomData(dir, 'data:image/png;base64,').ok, false);
    const big = 'data:image/png;base64,' + 'A'.repeat(Math.ceil(((banner.MAX_BYTES + 10) * 4) / 3));
    assert.strictEqual(banner.setCustomData(dir, big).ok, false);
});

test('setCustomData(null) clears any stored banner', () => {
    const dir = tmpDir('clear');
    banner.setCustomData(dir, `data:image/png;base64,${PNG.toString('base64')}`);
    const res = banner.setCustomData(dir, null);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.dataUrl, '');
    assert.strictEqual(banner.getCustom(dir).dataUrl, '');
});

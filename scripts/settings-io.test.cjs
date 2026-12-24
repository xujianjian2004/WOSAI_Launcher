'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const io = require('../electron/settings-io.cjs');

test('clean paths drop control chars (newline out of a spawn/bat arg)', () => {
    const r = io.sanitizeForStore({
        comfyDir: 'D:\\Comfy\nUI\\x',
        gitPath: 'C:\\a\rb',
        pythonPath: 'p\x00y'
    });
    assert.equal(r.comfyDir, 'D:\\ComfyUI\\x');
    assert.equal(r.gitPath, 'C:\\ab');
    assert.equal(r.pythonPath, 'py');
});

test('non-http(s) mirror/proxy URLs are dropped, http(s) kept', () => {
    const r = io.sanitizeForStore({
        githubMirrorUrl: 'ext::sh -c whoami',
        pypiMirrorUrl: 'file:///etc/passwd',
        hfMirrorUrl: 'https://hf-mirror.com',
        proxyUrl: 'http://127.0.0.1:7890'
    });
    assert.equal(r.githubMirrorUrl, '');
    assert.equal(r.pypiMirrorUrl, '');
    assert.equal(r.hfMirrorUrl, 'https://hf-mirror.com');
    assert.equal(r.proxyUrl, 'http://127.0.0.1:7890');
});

test('fields absent in the payload are NOT emitted (keep stored/default)', () => {
    const r = io.sanitizeForStore({ comfyDir: 'X' });
    assert.ok(!('githubMirrorUrl' in r), 'absent url must not be written as empty');
    assert.ok(!('useProxy' in r), 'absent bool must not be forced false');
    assert.equal(r.comfyDir, 'X');
    // present values ARE written even when they are the "off"/empty shape
    const r2 = io.sanitizeForStore({ useProxy: false, proxyUrl: '' });
    assert.equal(r2.useProxy, false);
    assert.equal(r2.proxyUrl, '');
});

test('updateChannel accepts a safe release tag, rejects junk', () => {
    assert.equal(io.sanitizeForStore({ updateChannel: 'dev' }).updateChannel, 'dev');
    assert.equal(io.sanitizeForStore({ updateChannel: 'release-2026.12' }).updateChannel, 'release-2026.12');
    assert.ok(!('updateChannel' in io.sanitizeForStore({ updateChannel: 'a\nb' })));
    assert.ok(!('updateChannel' in io.sanitizeForStore({ updateChannel: 'ext::sh' })));
});

test('modelLibraries drop unsafe category keys but keep the well-formed ones', () => {
    const r = io.sanitizeForStore({
        modelLibraries: [
            {
                id: 'l1',
                name: 'Lib',
                basePath: 'D:\\models',
                enabled: true,
                mapping: { checkpoints: 'ckpts/', 'evil\nkey': 'x', ok_key: 'v/' }
            }
        ]
    });
    assert.deepEqual(Object.keys(r.modelLibraries[0].mapping).sort(), ['checkpoints', 'ok_key']);
});

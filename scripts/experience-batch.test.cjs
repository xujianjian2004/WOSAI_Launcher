'use strict';

const test = require('node:test');
const assert = require('node:assert');
const hotkeys = require('../electron/hotkey-service.cjs');
const settingsIo = require('../electron/settings-io.cjs');
const catalog = require('../electron/offline-catalog.cjs');

test('validateAccelerator accepts modifier combos and rejects junk', () => {
    assert.strictEqual(hotkeys.validateAccelerator('Ctrl+Alt+W'), 'Ctrl+Alt+W');
    assert.strictEqual(
        hotkeys.validateAccelerator(' CommandOrControl+Shift+F5 '),
        'CommandOrControl+Shift+F5'
    );
    assert.strictEqual(hotkeys.validateAccelerator('Ctrl+Space'), 'Ctrl+Space');
    assert.strictEqual(hotkeys.validateAccelerator('Ctrl+1'), 'Ctrl+1');
    assert.strictEqual(hotkeys.validateAccelerator('W'), null); // bare key steals typing
    assert.strictEqual(hotkeys.validateAccelerator('Ctrl+'), null); // no key
    assert.strictEqual(hotkeys.validateAccelerator('Ctrl+Alt+'), null);
    assert.strictEqual(hotkeys.validateAccelerator('Hyper+Ctrl+Q'), null); // unknown modifier
    assert.strictEqual(hotkeys.validateAccelerator('Ctrl+Hello'), null); // multi-char non-named key
    assert.strictEqual(hotkeys.validateAccelerator(''), null);
});

test('settings sanitize keeps only whitelisted, well-typed values', () => {
    const clean = settingsIo.sanitize({
        customArgs: '--port 9000',
        usePypiMirror: true,
        githubToken: 'ghp_x', // secrets never travel
        hotkeyToggleWindow: 'Ctrl+Alt+W',
        hotkeyStartStop: 'nonsense',
        environments: [{ id: 'x' }], // roster never travels
        comfyDir: '/somewhere', // paths never travel
        activeEnvId: 'x',
        active: 'yes',
        useProxy: 'true', // wrong type dropped
        pythonPath: 'C:/py/python.exe' // not whitelisted
    });
    assert.deepStrictEqual(Object.keys(clean).sort(), ['customArgs', 'hotkeyToggleWindow', 'usePypiMirror']);
    assert.strictEqual(clean.hotkeyStartStop, undefined);
    assert.strictEqual(clean.githubToken, undefined);
});

test('accelerator "" clears, and export wraps with kind/version', () => {
    const doc = settingsIo.buildExport({ hotkeyToggleWindow: '', customArgs: '--cpu' });
    assert.strictEqual(doc.kind, settingsIo.FILE_KIND);
    assert.strictEqual(doc.version, 1);
    assert.strictEqual(doc.settings.hotkeyToggleWindow, '');
    assert.strictEqual(doc.settings.customArgs, '--cpu');
});

test('parseImport accepts wrapped and bare files, rejects junk', () => {
    const wrapped = JSON.stringify(
        settingsIo.buildExport({ proxyUrl: 'http://127.0.0.1:7890', useProxy: true })
    );
    assert.strictEqual(settingsIo.parseImport(wrapped).ok, true);
    const bare = JSON.stringify({ customArgs: '--cpu' });
    const res = settingsIo.parseImport(bare);
    assert.strictEqual(res.ok, true);
    assert.deepStrictEqual(res.settings, { customArgs: '--cpu' });
    assert.strictEqual(settingsIo.parseImport('not json').ok, false);
    assert.strictEqual(settingsIo.parseImport('[1,2]').ok, false);
    assert.strictEqual(settingsIo.parseImport('{"unknown":1}').ok, false); // nothing importable
});

test('offline catalog matches the registry item shape and filters by query', () => {
    const all = catalog.search('');
    assert.ok(all.length >= 10, 'curated list should cover the popular nodes');
    const first = all[0];
    for (const key of ['id', 'name', 'description', 'repository', 'version', 'downloads', 'stars']) {
        assert.ok(key in first, `missing field ${key}`);
    }
    assert.ok(/^https:\/\/github\.com\//.test(first.repository));
    const hits = catalog.search('manager');
    assert.ok(hits.length >= 1 && hits[0].name === 'ComfyUI-Manager');
    assert.strictEqual(catalog.search('zzz-definitely-nothing').length, 0);
});

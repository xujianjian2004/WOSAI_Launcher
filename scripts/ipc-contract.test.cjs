const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const contract = require('../electron/ipc-contract.cjs');
const defaults = require('../electron/defaults.json');
const { safeExternalUrl, isAppFileUrl } = require('../electron/safe-external-url.cjs');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('IPC channels are unique within and across invoke/event tables', () => {
    const invokes = contract.invokeChannels();
    const events = contract.eventChannels();
    assert.equal(new Set(invokes).size, invokes.length, 'duplicate invoke channel');
    assert.equal(new Set(events).size, events.length, 'duplicate event channel');
    for (const channel of invokes) {
        assert.ok(!events.includes(channel), `channel declared as both invoke and event: ${channel}`);
    }
});

test('types/electronApi.ts Window.electronAPI stays in sync with the IPC contract', () => {
    const types = read('types/electronApi.ts');
    const start = types.indexOf('electronAPI: {');
    assert.ok(start >= 0, 'Window.electronAPI declaration not found');
    // Indentation-agnostic: members sit exactly one level inside the declaration,
    // nested object-type properties deeper, however Prettier reflows the block.
    const indent = start - (types.lastIndexOf('\n', start) + 1);
    const end = types.indexOf(`\n${' '.repeat(indent)}}`, start);
    assert.ok(end > start, 'Window.electronAPI block end not found');
    const block = types.slice(start, end);
    const memberRe = new RegExp(`^ {${indent + 4}}(\\w+)\\s*[:(]`, 'gm');
    const declared = new Set([...block.matchAll(memberRe)].map((m) => m[1]));
    const expected = new Set([
        ...Object.keys(contract.INVOKE_METHODS),
        ...Object.keys(contract.EVENTS).filter((k) => !k.startsWith('_')),
        'onLog',
        'removeLogListener'
    ]);
    assert.deepEqual([...declared].sort(), [...expected].sort());
});

test('main and renderer consume one shared defaults file', () => {
    const mainSettings = read('electron/main-settings.cjs');
    const app = read('App.tsx');
    assert.match(mainSettings, /require\('\.\/defaults\.json'\)/);
    assert.match(app, /import electronDefaults from '\.\/electron\/defaults\.json'/);
    assert.ok(
        !/ghproxy\.net|pypi\.tuna\.tsinghua\.edu\.cn|hf-mirror\.com/.test(app),
        'App.tsx must not duplicate mirror defaults'
    );
    for (const field of ['comfyDir', 'githubToken', 'launchPreset', 'modelsPath', 'activeEnvId']) {
        assert.ok(field in defaults, `missing default field: ${field}`);
    }
});

test('safeExternalUrl only permits absolute http(s) URLs', () => {
    assert.equal(safeExternalUrl('https://github.com/owner/repo'), 'https://github.com/owner/repo');
    assert.equal(safeExternalUrl('http://127.0.0.1:8188/'), 'http://127.0.0.1:8188/');
    for (const bad of [
        '',
        null,
        undefined,
        'javascript:alert(1)',
        'data:text/html,x',
        'file:///C:/Windows/System32/cmd.exe',
        'httpfoo://evil.example',
        'httpsomething://evil.example',
        'C:\\Windows\\cmd.exe',
        '//evil.example/path'
    ]) {
        assert.equal(safeExternalUrl(bad), '', `unexpectedly allowed: ${String(bad)}`);
    }
});

test('isAppFileUrl resolves file URLs correctly on Windows and blocks outside paths', () => {
    const distRoot = path.join(root, 'dist');
    const inside = pathToFileURL(path.join(distRoot, 'index.html')).href;
    const sibling = pathToFileURL(path.join(root, 'dist-evil', 'index.html')).href;
    assert.equal(isAppFileUrl(inside, distRoot), true);
    assert.equal(isAppFileUrl(sibling, distRoot), false);
    assert.equal(isAppFileUrl('https://example.com/index.html', distRoot), false);
    assert.equal(isAppFileUrl('file:///%E0%A4%A', distRoot), false);
    assert.equal(isAppFileUrl('', distRoot), false);
});

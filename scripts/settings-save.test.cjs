'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('module');
const envModel = require('../electron/environments.cjs');

function setup(t, { hardwareStub } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-settings-save-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const configPath = path.join(dir, 'launcher-settings.json');
    const initial = {
        comfyDir: 'D:/envA',
        pythonPath: 'D:/envA/python.exe',
        gitPath: '',
        customArgs: '--listen',
        useProxy: true,
        proxyUrl: 'http://127.0.0.1:7890',
        usePypiMirror: false,
        pypiMirrorUrl: 'https://pypi.tuna.tsinghua.edu.cn/simple',
        environments: [
            {
                id: 'a',
                name: 'A',
                comfyDir: 'D:/envA',
                pythonPath: 'D:/envA/python.exe',
                gitPath: ''
            },
            {
                id: 'b',
                name: 'B',
                comfyDir: 'D:/envB',
                pythonPath: 'D:/envB/python.exe',
                gitPath: ''
            }
        ],
        activeEnvId: 'a'
    };
    fs.writeFileSync(configPath, JSON.stringify(initial, null, 2), 'utf8');

    const handlers = new Map();
    const fakeElectron = { ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) }, dialog: {} };
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return fakeElectron;
        if (hardwareStub && request.endsWith('hardware-stats.cjs')) return hardwareStub;
        return originalLoad.call(this, request, parent, isMain);
    };
    const file = path.resolve(__dirname, '../electron/ipc/settings.cjs');
    delete require.cache[file];
    t.after(() => {
        Module._load = originalLoad;
        delete require.cache[file];
    });

    const getSettings = () => envModel.expandActive(JSON.parse(fs.readFileSync(configPath, 'utf8')));
    const proxyCalls = [];
    const hotkeyCalls = [];
    require(file)({
        getSettings,
        mergeWithSavedSettings: (s) => ({ ...getSettings(), ...(s || {}) }),
        getComfyDir: (s) => (s && s.comfyDir) || '',
        describeEnvironment: (d) => ({
            comfyDir: d,
            layout: 'unknown',
            python: { executable: '', source: 'default', pythonHome: '', venv: '' },
            git: { executable: '', source: 'missing' }
        }),
        isComfyRunning: () => false,
        configPath,
        getMainWindow: () => null,
        invalidateSettingsCache: () => {},
        applyProxy: async (s) => {
            proxyCalls.push(s);
        },
        applyHotkeys: (s) => hotkeyCalls.push(s),
        applyGitSafeDir: () => {},
        getRuntimePort: () => 0
    });
    return {
        handlers,
        read: () => JSON.parse(fs.readFileSync(configPath, 'utf8')),
        getSettings,
        proxyCalls,
        hotkeyCalls
    };
}

test('partial save-settings keeps stored fields, active env paths and proxy state', async (t) => {
    const { handlers, read, proxyCalls } = setup(t);
    const ok = await handlers.get('save-settings')({}, { useGitHubProxy: true });
    assert.equal(ok, true);

    const stored = read();
    assert.equal(stored.useGitHubProxy, true);
    assert.equal(stored.customArgs, '--listen', 'fields absent from the payload must survive');
    assert.equal(stored.useProxy, true);
    assert.equal(stored.proxyUrl, 'http://127.0.0.1:7890');
    assert.equal(stored.activeEnvId, 'a');
    const a = stored.environments.find((e) => e.id === 'a');
    const b = stored.environments.find((e) => e.id === 'b');
    assert.equal(a.comfyDir, 'D:/envA', 'partial payload must not wipe active env paths');
    assert.equal(a.pythonPath, 'D:/envA/python.exe');
    assert.equal(b.comfyDir, 'D:/envB', 'other envs stay intact');

    // applyProxy receives the full persisted settings, not the partial payload.
    assert.equal(proxyCalls.length, 1);
    assert.equal(proxyCalls[0].useProxy, true);
    assert.equal(proxyCalls[0].proxyUrl, 'http://127.0.0.1:7890');
});

test('full save-settings can edit or intentionally clear active env paths', async (t) => {
    const { handlers, read, getSettings } = setup(t);
    const full = { ...getSettings(), comfyDir: 'D:/envNew', pythonPath: 'D:/envNew/python.exe' };
    assert.equal(await handlers.get('save-settings')({}, full), true);
    let stored = read();
    assert.equal(stored.environments.find((e) => e.id === 'a').comfyDir, 'D:/envNew');
    assert.equal(stored.environments.find((e) => e.id === 'b').comfyDir, 'D:/envB');

    // An explicitly supplied empty string is a real edit and must clear the path.
    const cleared = { ...getSettings(), comfyDir: '' };
    assert.equal(await handlers.get('save-settings')({}, cleared), true);
    stored = read();
    assert.equal(stored.environments.find((e) => e.id === 'a').comfyDir, '');
});

test('save-settings sanitizes a hostile environment roster before persisting', async (t) => {
    const { handlers, read, getSettings } = setup(t);
    const hostile = {
        ...getSettings(),
        activeEnvId: 'a',
        environments: [
            { id: 'a', name: 'A', comfyDir: 'D:/envA', pythonPath: 'D:/envA/python.exe', gitPath: '' },
            {
                id: 'b',
                name: 'B',
                comfyDir: 123,
                pythonPath: {},
                gitPath: [],
                extra: 'dropped'
            }
        ]
    };
    assert.equal(await handlers.get('save-settings')({}, hostile), true);
    const stored = read();
    const b = stored.environments.find((e) => e.id === 'b');
    assert.equal(b.comfyDir, '');
    assert.equal(b.pythonPath, '');
    assert.equal(b.gitPath, '');
    assert.equal('extra' in b, false, 'unknown roster fields must be dropped');
});

test('mergeWithSavedSettings ignores prototype-pollution keys', () => {
    const { createSettingsStore } = require('../electron/main-settings.cjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-merge-settings-'));
    try {
        const store = createSettingsStore({ getLauncherDir: () => dir });
        const payload = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"x":1},"useProxy":true}');
        const merged = store.mergeWithSavedSettings(payload);
        assert.equal(Object.getPrototypeOf(merged), Object.prototype);
        assert.equal({}.polluted, undefined);
        assert.equal(merged.useProxy, true);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('hardware-stats uses the validated port parser for customArgs', async (t) => {
    let captured = null;
    const hardwareStub = {
        collect: async (args) => {
            captured = args;
            return { ok: true };
        }
    };
    const { handlers } = setup(t, { hardwareStub });
    const stats = handlers.get('hardware-stats');

    // Out-of-range --port must fall back to 8188, matching port-service.resolvePort.
    await stats({}, { customArgs: '--port 80' });
    assert.equal(captured.port, 8188);
    await stats({}, { customArgs: '--port 99999' });
    assert.equal(captured.port, 8188);

    // Valid port is honoured.
    await stats({}, { customArgs: '--port 9000' });
    assert.equal(captured.port, 9000);
    await stats({}, { customArgs: '--port=9100' });
    assert.equal(captured.port, 9100);
});

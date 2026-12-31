'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('module');
const envModel = require('../electron/environments.cjs');

function setup(t, { isComfyRunning = () => false } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-env-ipc-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const configPath = path.join(dir, 'launcher-settings.json');
    const initial = {
        comfyDir: 'D:/envA',
        pythonPath: 'D:/envA/python.exe',
        gitPath: '',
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
    const fakeElectron = { ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) } };
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return fakeElectron;
        return originalLoad.call(this, request, parent, isMain);
    };
    const file = path.resolve(__dirname, '../electron/ipc/environments.cjs');
    delete require.cache[file];
    t.after(() => {
        Module._load = originalLoad;
        delete require.cache[file];
    });

    const getSettings = () => envModel.expandActive(JSON.parse(fs.readFileSync(configPath, 'utf8')));
    const logs = [];
    require(file)({
        getSettings,
        configPath,
        sendLog: (m) => logs.push(m),
        resetComfyDirCache: () => {},
        getComfyDir: (s) => s.comfyDir,
        describeEnvironment: (dir) => ({
            comfyDir: dir,
            layout: 'unknown',
            python: { executable: '', source: 'default', pythonHome: '', venv: '' },
            git: { executable: '', source: 'missing' }
        }),
        invalidateSettingsCache: () => {},
        applyGitSafeDir: () => {},
        isComfyRunning
    });
    return { handlers, configPath, read: () => JSON.parse(fs.readFileSync(configPath, 'utf8')) };
}

test('env-set-active keeps the target environment paths (no stale-path overwrite)', async (t) => {
    const { handlers, read } = setup(t);
    const res = await handlers.get('env-set-active')({}, 'b');
    assert.equal(res.ok, true);
    assert.equal(res.activeEnvId, 'b');
    assert.equal(res.settings.comfyDir, 'D:/envB', 'returned settings must expose the new env paths');

    const stored = read();
    assert.equal(stored.activeEnvId, 'b');
    const a = stored.environments.find((e) => e.id === 'a');
    const b = stored.environments.find((e) => e.id === 'b');
    assert.equal(a.comfyDir, 'D:/envA', 'untouched env keeps its paths');
    assert.equal(b.comfyDir, 'D:/envB', 'new active env must NOT be overwritten with the old env paths');
    assert.equal(b.pythonPath, 'D:/envB/python.exe');
});

test('env-remove of the active environment preserves the fallback env paths', async (t) => {
    const { handlers, read } = setup(t);
    // Make B active first, then remove B. A becomes active and must keep D:/envA.
    await handlers.get('env-set-active')({}, 'b');
    const res = await handlers.get('env-remove')({}, 'b');
    assert.equal(res.ok, true);
    assert.equal(res.activeEnvId, 'a');

    const stored = read();
    assert.equal(stored.environments.length, 1);
    assert.equal(stored.environments[0].id, 'a');
    assert.equal(stored.environments[0].comfyDir, 'D:/envA', 'removed env paths must not leak into env A');
    assert.equal(stored.environments[0].pythonPath, 'D:/envA/python.exe');
});

test('env-set-active refuses to switch while ComfyUI is running', async (t) => {
    let running = true;
    const { handlers, read } = setup(t, { isComfyRunning: () => running });
    const res = await handlers.get('env-set-active')({}, 'b');
    assert.equal(res.ok, false);
    assert.equal(res.code, 'COMFY_RUNNING');
    assert.equal(read().activeEnvId, 'a', 'stored active environment must not change');

    running = false;
    const switched = await handlers.get('env-set-active')({}, 'b');
    assert.equal(switched.ok, true);
    assert.equal(switched.activeEnvId, 'b');
});

test('env-remove refuses to remove the active environment while ComfyUI is running', async (t) => {
    const { handlers, read } = setup(t, { isComfyRunning: () => true });
    const active = await handlers.get('env-remove')({}, 'a');
    assert.equal(active.ok, false);
    assert.equal(active.code, 'COMFY_RUNNING');
    assert.equal(read().environments.length, 2);

    // Removing an inactive entry does not disturb the running install.
    const inactive = await handlers.get('env-remove')({}, 'b');
    assert.equal(inactive.ok, true);
    assert.equal(read().environments.length, 1);
    assert.equal(read().activeEnvId, 'a');
});

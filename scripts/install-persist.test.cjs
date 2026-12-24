'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

test('install-run persists settings atomically and surfaces persistence failures', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-install-cfg-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    const installResult = {
        comfyDir: path.join(dir, 'installed', 'root'),
        pythonPath: path.join(dir, 'py.exe')
    };
    const handlers = new Map();
    const fakeElectron = { ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) } };
    const fakeInstaller = {
        installComfyUI: async () => installResult,
        detectBasePython: async () => null,
        preflightTarget: () => ({ ok: true })
    };

    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return fakeElectron;
        if (request.endsWith('comfy-installer.cjs')) return fakeInstaller;
        return originalLoad.call(this, request, parent, isMain);
    };
    const file = path.resolve(__dirname, '../electron/ipc/install.cjs');
    delete require.cache[file];
    t.after(() => {
        Module._load = originalLoad;
        delete require.cache[file];
    });

    const registerInstall = require(file);
    // Capture listeners registered on a single ipcMain instance so both runs share
    // one activeToken module state cleanly.
    let currentDoneResolve = null;
    const fakeWin = {
        isDestroyed: () => false,
        webContents: {
            send: (channel, payload) => {
                if (channel === 'install-done' && currentDoneResolve) currentDoneResolve(payload);
            }
        }
    };
    const logs = [];
    let invalidated = 0;

    // First register to writable configPath.
    const writableConfig = path.join(dir, 'launcher-settings.json');
    registerInstall({
        sendLog: (message, type) => logs.push({ message, type }),
        getSettings: () => ({}),
        getComfyDir: (s) => s.comfyDir,
        mergeWithSavedSettings: (s) => ({ ...(s || {}) }),
        configPath: writableConfig,
        getMainWindow: () => fakeWin,
        invalidateSettingsCache: () => {
            invalidated += 1;
        }
    });
    const run = handlers.get('install-run');

    const p1Done = new Promise((resolve) => {
        currentDoneResolve = resolve;
    });
    assert.deepStrictEqual(run({}, {}, { targetDir: dir }), { ok: true, started: true });
    const res1 = await p1Done;
    await new Promise((resolve) => setImmediate(resolve)); // let activeToken reset

    assert.strictEqual(res1.ok, true);
    assert.strictEqual(res1.persisted, true);
    const saved = JSON.parse(fs.readFileSync(writableConfig, 'utf8'));
    assert.strictEqual(saved.comfyDir, installResult.comfyDir);
    assert.strictEqual(saved.pythonPath, installResult.pythonPath);
    assert.strictEqual(fs.existsSync(`${writableConfig}.tmp`), false, 'staging tmp renamed away');
    assert.strictEqual(invalidated, 1);

    // Second run targets a configPath whose parent directory does not exist.
    // Install itself succeeds on disk, but persistence failure must be surfaced.
    handlers.clear();
    logs.length = 0;
    const missingDirConfig = path.join(dir, 'does-not-exist', 'launcher-settings.json');
    registerInstall({
        sendLog: (message, type) => logs.push({ message, type }),
        getSettings: () => ({}),
        getComfyDir: (s) => s.comfyDir,
        mergeWithSavedSettings: (s) => ({ ...(s || {}) }),
        configPath: missingDirConfig,
        getMainWindow: () => fakeWin,
        invalidateSettingsCache: () => {
            invalidated += 1;
        }
    });
    const run2 = handlers.get('install-run');
    const p2Done = new Promise((resolve) => {
        currentDoneResolve = resolve;
    });
    run2({}, {}, { targetDir: dir });
    const res2 = await p2Done;

    assert.strictEqual(res2.ok, true);
    assert.strictEqual(res2.persisted, false);
    assert.match(res2.message, /设置/);
    assert.ok(logs.some((entry) => entry.type === 'error' && /设置文件失败/.test(entry.message)));
    assert.strictEqual(invalidated, 1, 'cache invalidation skipped on failed persist');
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const Module = require('module');
const realChildProcess = require('child_process');
const upgrade = require('../electron/upgrade-service.cjs');

test('run-update-script locates ComfyUI/requirements.txt and mutually excludes pip tasks', async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-maint-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const comfyDir = path.join(root, 'pack');
    const comfySource = path.join(comfyDir, 'ComfyUI');
    const pythonExe = path.join(comfyDir, 'python_embeded', 'python.exe');
    fs.mkdirSync(path.dirname(pythonExe), { recursive: true });
    fs.writeFileSync(pythonExe, '', 'utf8');
    fs.mkdirSync(comfySource, { recursive: true });
    // Only ComfyUI/requirements.txt exists — root/requirements.txt deliberately absent.
    fs.writeFileSync(path.join(comfySource, 'requirements.txt'), 'torch\n', 'utf8');

    const handlers = new Map();
    const fakeElectron = { ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) }, dialog: {} };
    const spawned = [];
    const fakeSpawn = (cmd, args, opts) => {
        const child = new EventEmitter();
        child.pid = 61000 + spawned.length;
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        spawned.push({ cmd, args, opts, child });
        return child;
    };

    let comfyRunning = false;
    let backupBusy = false;
    const logs = [];

    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return fakeElectron;
        if (request === 'child_process' && parent && parent.filename.endsWith('ipc\\env.cjs')) {
            return { ...realChildProcess, spawn: fakeSpawn };
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    const envFile = path.resolve(__dirname, '../electron/ipc/env.cjs');
    delete require.cache[envFile];
    t.after(() => {
        Module._load = originalLoad;
        delete require.cache[envFile];
    });

    const registerEnv = require(envFile);
    registerEnv({
        getMainWindow: () => null,
        sendLog: (message, type) => logs.push({ message, type }),
        mergeWithSavedSettings: (s) => ({ ...(s || {}) }),
        getComfyDir: () => comfyDir,
        resolvePythonForSettings: () => ({ pythonExe, pythonReady: true }),
        isBackupBusy: () => backupBusy,
        isComfyRunning: () => comfyRunning
    });

    const runUpdate = handlers.get('run-update-script');
    const envInstall = handlers.get('env-install');
    assert.ok(runUpdate && envInstall);

    // Refused while ComfyUI is running, no process spawned.
    comfyRunning = true;
    const runningRes = await runUpdate({});
    assert.deepStrictEqual(runningRes.code, 'COMFY_RUNNING');
    assert.strictEqual(runningRes.success, false);
    assert.strictEqual(spawned.length, 0);

    // Refused while backup is running.
    comfyRunning = false;
    backupBusy = true;
    assert.strictEqual((await runUpdate({})).code, 'BUSY');
    assert.strictEqual(spawned.length, 0);
    backupBusy = false;

    // Normal run on Desktop/非便携 layout: must find ComfyUI/requirements.txt.
    // run-update-script now awaits the shared pip queue first, so give the
    // microtask a turn before asserting the spawn happened.
    const p1 = runUpdate({});
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(spawned.length, 1, 'requirements install spawned');
    assert.deepStrictEqual(spawned[0].args, [
        '-m',
        'pip',
        'install',
        '-r',
        path.join(comfySource, 'requirements.txt')
    ]);
    assert.strictEqual(spawned[0].opts.cwd, comfySource);

    // While update script is running, both a second run-update-script and a pip
    // install via env-install are refused as BUSY.
    const concurrentUpdate = await runUpdate({});
    assert.strictEqual(concurrentUpdate.code, 'BUSY');
    const concurrentPip = await envInstall({}, {}, { spec: 'requests' });
    assert.deepStrictEqual(concurrentPip, { ok: false, code: 'BUSY' });
    assert.strictEqual(spawned.length, 1, 'no extra process spawned while lock held');

    spawned[0].child.stdout.emit('data', Buffer.from('installing package\n'));
    spawned[0].child.emit('close', 0);
    const done1 = await p1;
    assert.strictEqual(done1.success, true);

    // Lock is released after completion: a second run (now with update_comfyui.bat
    // present) can start normally, and its output buffer stays bounded.
    const updateDir = path.join(comfyDir, 'update');
    fs.mkdirSync(updateDir, { recursive: true });
    fs.writeFileSync(path.join(updateDir, 'update_comfyui.bat'), '@echo off\n', 'utf8');

    const p2 = runUpdate({});
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(spawned.length, 2, 'lock released after previous run finished');
    assert.strictEqual(spawned[1].cmd, 'cmd.exe');
    spawned[1].child.stdout.emit('data', Buffer.from('x'.repeat(70000)));
    spawned[1].child.emit('close', 0);
    const done2 = await p2;
    assert.strictEqual(done2.success, true);
    assert.ok(done2.output.length <= 65536, 'captured output is capped');
});

test('run-update-script queues behind a held pip queue instead of racing it', async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-queue-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const comfyDir = path.join(root, 'pack');
    const comfySource = path.join(comfyDir, 'ComfyUI');
    const pythonExe = path.join(comfyDir, 'python_embeded', 'python.exe');
    fs.mkdirSync(path.dirname(pythonExe), { recursive: true });
    fs.writeFileSync(pythonExe, '', 'utf8');
    fs.mkdirSync(comfySource, { recursive: true });
    fs.writeFileSync(path.join(comfySource, 'requirements.txt'), 'torch\n', 'utf8');

    const handlers = new Map();
    const fakeElectron = { ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) }, dialog: {} };
    const spawned = [];
    const fakeSpawn = (cmd, args, opts) => {
        const child = new EventEmitter();
        child.pid = 62000 + spawned.length;
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        spawned.push({ cmd, args, opts, child });
        return child;
    };

    const pipQueue = require('../electron/pip-queue.cjs');
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return fakeElectron;
        if (request === 'child_process' && parent && parent.filename.endsWith('ipc\\env.cjs')) {
            return { ...realChildProcess, spawn: fakeSpawn };
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    const envFile = path.resolve(__dirname, '../electron/ipc/env.cjs');
    delete require.cache[envFile];
    t.after(() => {
        Module._load = originalLoad;
        delete require.cache[envFile];
    });

    const registerEnv = require(envFile);
    registerEnv({
        getMainWindow: () => null,
        sendLog: () => {},
        mergeWithSavedSettings: (s) => ({ ...(s || {}) }),
        getComfyDir: () => comfyDir,
        resolvePythonForSettings: () => ({ pythonExe, pythonReady: true }),
        isBackupBusy: () => false,
        isComfyRunning: () => false
    });

    // An extension task holds the shared queue: the core sync must wait for its
    // turn (2026-12-25 regression: both ran pip over one site-packages at once).
    const releaseExtension = await pipQueue.acquire('extension-task');
    const pending = handlers.get('run-update-script')({});
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(spawned.length, 0, 'no pip spawn while the queue is held');

    // While queued, the claimed core-sync slot also refuses env-page pip tasks.
    const concurrentPip = await handlers.get('env-install')({}, {}, { spec: 'requests' });
    assert.deepStrictEqual(concurrentPip, { ok: false, code: 'BUSY' });

    releaseExtension();
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(spawned.length, 1, 'spawned once the queue turned over');
    spawned[0].child.emit('close', 0);
    const result = await pending;
    assert.strictEqual(result.success, true);
    assert.strictEqual(pipQueue.isBusy(), false, 'queue freed after the sync finished');
});

test('kernel-upgrade-inplace validates ref and running state and enforces single-flight', async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-kupg-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const gitExe = path.join(root, 'git.exe');
    const pythonExe = path.join(root, 'python.exe');
    fs.writeFileSync(gitExe, '', 'utf8');
    fs.writeFileSync(pythonExe, '', 'utf8');

    const handlers = new Map();
    const fakeElectron = { ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) } };
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return fakeElectron;
        return originalLoad.call(this, request, parent, isMain);
    };
    const file = path.resolve(__dirname, '../electron/ipc/kernel-upgrade.cjs');
    delete require.cache[file];
    let comfyRunning = false;
    let inPlaceCalls = 0;
    const deferreds = [];
    const origInPlace = upgrade.upgradeInPlace;

    t.after(() => {
        Module._load = originalLoad;
        upgrade.upgradeInPlace = origInPlace;
        delete require.cache[file];
    });

    const registerKernel = require(file);
    registerKernel({
        mergeWithSavedSettings: (s) => ({ ...(s || {}) }),
        getComfyDir: () => root,
        describeEnvironment: () => ({ python: { executable: pythonExe }, git: { executable: gitExe } }),
        getLauncherDir: () => root,
        sendLog() {},
        getSettings: () => ({}),
        isComfyRunning: () => comfyRunning,
        isEnvBusy: () => false,
        isBackupBusy: () => false
    });

    upgrade.upgradeInPlace = () => {
        inPlaceCalls += 1;
        return new Promise((resolve) => deferreds.push(resolve));
    };

    const inplace = handlers.get('kernel-upgrade-inplace');
    const syncSource = handlers.get('kernel-sync-source');

    // Unsafe refs rejected before service call.
    for (const ref of ['-f', '--force', 'master --force', '../escape']) {
        const res = await inplace({}, {}, ref);
        assert.strictEqual(res.ok, false);
        assert.strictEqual(res.code, 'BAD_REF');
    }
    assert.strictEqual(inPlaceCalls, 0);

    // ComfyUI running guard covers both in-place upgrade and source sync.
    comfyRunning = true;
    assert.strictEqual((await inplace({}, {}, 'v1.2.3')).code, 'COMFY_RUNNING');
    assert.strictEqual((await syncSource({}, {}, 'master')).code, 'COMFY_RUNNING');
    assert.strictEqual(inPlaceCalls, 0);
    comfyRunning = false;

    // Single-flight: second upgrade or concurrent sync while first runs is BUSY.
    const first = inplace({}, {}, 'v1.2.3');
    assert.strictEqual(inPlaceCalls, 1);
    assert.strictEqual((await inplace({}, {}, 'v1.2.4')).code, 'BUSY');
    assert.strictEqual((await syncSource({}, {}, 'master')).code, 'BUSY');
    assert.strictEqual(inPlaceCalls, 1);

    deferreds[0]({ ok: true, oldCommit: 'abcdef123456', manifest: path.join(root, 'snap.txt') });
    assert.strictEqual((await first).ok, true);

    // Lock released after first settled.
    const third = inplace({}, {}, 'v1.2.5');
    assert.strictEqual(inPlaceCalls, 2);
    deferreds[1]({ ok: true, oldCommit: 'abcdef123456', manifest: path.join(root, 'snap.txt') });
    assert.strictEqual((await third).ok, true);
});

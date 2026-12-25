'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const Module = require('module');
const realChildProcess = require('child_process');
const realIdentity = require('../electron/comfy-identity.cjs');
const { terminateComfyProcess } = require('../electron/comfy-stop.cjs');

// ---------------------------------------------------------------------------
// 1. Real terminateComfyProcess behaviour on Windows
// ---------------------------------------------------------------------------

test('terminateComfyProcess kills a real spawned process and confirms it is gone', async () => {
    if (process.platform !== 'win32') return;
    const child = realChildProcess.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        stdio: 'ignore',
        windowsHide: true
    });
    try {
        await new Promise((resolve) => child.once('spawn', resolve));
        assert.ok(realIdentity.pidAlive(child.pid), 'dummy child started');
        await terminateComfyProcess({
            pid: child.pid,
            isOwnChild: true,
            ownProcess: child,
            comfyDir: os.tmpdir(),
            identity: { pidAlive: realIdentity.pidAlive, killStragglers: async () => [] },
            sendLog() {}
        });
        assert.strictEqual(realIdentity.pidAlive(child.pid), false, 'target process must be dead');
    } finally {
        try {
            child.kill();
        } catch (_e) {}
    }
});

test('terminateComfyProcess throws when target PID is still alive after taskkill', async () => {
    if (process.platform !== 'win32') return;
    // Find a PID that definitely does not exist so taskkill touches nothing real.
    let deadPid = 900000;
    while (realIdentity.pidAlive(deadPid)) deadPid += 1;
    await assert.rejects(
        terminateComfyProcess({
            pid: deadPid,
            isOwnChild: false,
            comfyDir: os.tmpdir(),
            identity: { pidAlive: () => true, killStragglers: async () => [] },
            sendLog() {},
            exitWaitMs: 150
        }),
        /仍在运行/
    );
});

// ---------------------------------------------------------------------------
// 2. stop-comfy / start-comfy state machine with controlled child & terminate
// ---------------------------------------------------------------------------

test('start-comfy / stop-comfy state machine keeps failure state and hides intentional-stop crash', async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-ipc-comfy-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const comfyDir = path.join(root, 'pack');
    const launcherDir = path.join(root, 'launcher');
    const fakePython = path.join(comfyDir, 'python_embeded', 'python.exe');
    fs.mkdirSync(path.dirname(fakePython), { recursive: true });
    fs.writeFileSync(fakePython, '', 'utf8');
    fs.mkdirSync(path.join(comfyDir, 'ComfyUI'), { recursive: true });
    fs.writeFileSync(path.join(comfyDir, 'ComfyUI', 'main.py'), '', 'utf8');
    fs.mkdirSync(path.join(launcherDir, '.launcher'), { recursive: true });

    const handlers = new Map();
    const fakeElectron = {
        ipcMain: {
            handle: (channel, fn) => handlers.set(channel, fn),
            on() {}
        },
        app: { getPath: () => root },
        shell: {}
    };
    const fakeChildren = [];
    const fakeSpawn = (cmd, args, opts) => {
        const child = new EventEmitter();
        child.pid = 53000 + fakeChildren.length;
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        child.spawnInfo = { cmd, args, opts };
        child.unref = () => child;
        fakeChildren.push(child);
        return child;
    };

    let terminateImpl = async () => {};
    let pidAliveValue = true;
    const statuses = [];
    const logs = [];

    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return fakeElectron;
        if (request === 'child_process' && parent && parent.filename.endsWith('ipc\\comfy.cjs')) {
            return { ...realChildProcess, spawn: fakeSpawn };
        }
        if (request.endsWith('comfy-launch.cjs')) {
            return {
                buildLaunchPlan: async () => ({ args: ['main.py'], env: { ...process.env }, port: 8188 })
            };
        }
        if (request.endsWith('comfy-probe.cjs')) {
            return { startReadyProbe: () => ({ stop() {} }) };
        }
        if (request.endsWith('comfy-stop.cjs') && parent && parent.filename.endsWith('ipc\\comfy.cjs')) {
            return {
                terminateComfyProcess: (opts) => terminateImpl(opts),
                killChildForQuit: async () => {}
            };
        }
        return originalLoad.call(this, request, parent, isMain);
    };

    const origDiscover = realIdentity.discoverRunning;
    const origPidAlive = realIdentity.pidAlive;
    realIdentity.discoverRunning = async () => null;
    realIdentity.pidAlive = () => pidAliveValue;

    t.after(() => {
        Module._load = originalLoad;
        realIdentity.discoverRunning = origDiscover;
        realIdentity.pidAlive = origPidAlive;
        delete require.cache[require.resolve('../electron/ipc/comfy.cjs')];
    });

    const comfyFile = path.resolve(__dirname, '../electron/ipc/comfy.cjs');
    delete require.cache[comfyFile];
    const comfyIpc = require(comfyFile);
    comfyIpc({
        ipcMain: fakeElectron.ipcMain,
        sendLog: (message, type) => logs.push({ message, type }),
        sendStatus: (phase, detail) => statuses.push({ phase, ...(detail || {}) }),
        mergeWithSavedSettings: (s) => ({ ...(s || {}) }),
        getComfyDir: () => comfyDir,
        getLauncherDir: () => launcherDir,
        describeEnvironment: () => ({
            layout: 'portable',
            python: { executable: fakePython, source: 'portable' },
            git: { executable: 'git.exe', source: 'system' }
        }),
        wosaiService: { isInstalling: async () => false }
    });

    const startHandler = handlers.get('start-comfy');
    const stopHandler = handlers.get('stop-comfy');
    assert.ok(startHandler && stopHandler);

    // 1) Unrequested non-zero exit is still reported as 'crashed'.
    await startHandler({}, {}, 'gpu');
    assert.strictEqual(comfyIpc.isRunning(), true);
    statuses.length = 0;
    fakeChildren[0].emit('close', 1);
    assert.strictEqual(comfyIpc.isRunning(), false);
    assert.strictEqual(statuses[statuses.length - 1].phase, 'crashed');

    // 2) User stop whose child exits non-zero (and close fires during taskkill) is 'stopped', never 'crashed'.
    await startHandler({}, {}, 'gpu');
    assert.strictEqual(comfyIpc.isRunning(), true);
    statuses.length = 0;
    terminateImpl = async () => {
        fakeChildren[1].emit('close', 1);
    };
    await stopHandler({});
    assert.strictEqual(comfyIpc.isRunning(), false);
    assert.ok(!statuses.some((s) => s.phase === 'crashed'), 'intentional stop must not emit crashed');
    assert.strictEqual(statuses[statuses.length - 1].phase, 'stopped');

    // 3) Failed stop while child is still alive keeps handle and restores 'running' status.
    await startHandler({}, {}, 'gpu');
    statuses.length = 0;
    pidAliveValue = true;
    terminateImpl = async () => {
        throw new Error('Access denied');
    };
    await assert.rejects(stopHandler({}), /Access denied/);
    assert.strictEqual(comfyIpc.isRunning(), true, 'live child handle must not be dropped on failed stop');
    assert.strictEqual(statuses[statuses.length - 1].phase, 'running');

    // Cleanup via a successful stop.
    pidAliveValue = false;
    terminateImpl = async () => {
        fakeChildren[2].emit('close', 0);
    };
    await stopHandler({});
    assert.strictEqual(comfyIpc.isRunning(), false);
});

test('open-terminal uses a distinct staging folder per invocation', async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-openterm-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const comfyDir = path.join(root, 'pack');
    fs.mkdirSync(path.join(comfyDir, 'ComfyUI'), { recursive: true });

    const handlers = new Map();
    const fakeElectron = {
        ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
        app: { getPath: () => root },
        shell: {}
    };
    const spawned = [];
    const fakeSpawn = (cmd, args, opts) => {
        spawned.push({ cmd, args, opts });
        return { unref() {} };
    };

    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return fakeElectron;
        if (request === 'child_process' && parent && /ipc[\\/]comfy(-utils)?\.cjs$/.test(parent.filename)) {
            return { ...realChildProcess, spawn: fakeSpawn };
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    const comfyFile = path.resolve(__dirname, '../electron/ipc/comfy.cjs');
    const comfyUtilsFile = path.resolve(__dirname, '../electron/ipc/comfy-utils.cjs');
    delete require.cache[comfyFile];
    delete require.cache[comfyUtilsFile];
    t.after(() => {
        Module._load = originalLoad;
        delete require.cache[comfyFile];
        delete require.cache[comfyUtilsFile];
    });

    require(comfyFile)({
        ipcMain: fakeElectron.ipcMain,
        sendLog() {},
        sendStatus() {},
        mergeWithSavedSettings: (s) => ({ ...(s || {}) }),
        getComfyDir: () => comfyDir,
        getLauncherDir: () => root,
        describeEnvironment: () => ({
            layout: 'portable',
            python: { executable: path.join(comfyDir, 'python_embeded', 'python.exe'), source: 'portable' },
            git: { executable: 'git.exe', source: 'system' }
        }),
        wosaiService: { isInstalling: async () => false }
    });

    const openTerminal = handlers.get('open-terminal');
    await openTerminal({}, {});
    await openTerminal({}, {});

    assert.strictEqual(spawned.length, 2);
    const bat1 = spawned[0].args[4];
    const bat2 = spawned[1].args[4];
    assert.ok(bat1.endsWith('launch_terminal.bat') && bat2.endsWith('launch_terminal.bat'));
    assert.notStrictEqual(bat1, bat2, 'two concurrent terminals never share the same batch file');
    assert.notStrictEqual(path.dirname(bat1), path.dirname(bat2));
    assert.strictEqual(spawned[0].opts.windowsHide, true);
    assert.ok(fs.readFileSync(bat1, 'utf8').includes('cd /d'));
    assert.ok(fs.readFileSync(bat2, 'utf8').includes('cd /d'));
});

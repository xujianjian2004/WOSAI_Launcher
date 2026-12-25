'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const SNAPSHOT_IPC = path.resolve(__dirname, '../electron/ipc/snapshot.cjs');
const envSnapshot = require('../electron/env-snapshot.cjs');

const FULL = 'a'.repeat(40);

function setup(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-snapshot-ipc-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));

    const handlers = new Map();
    const fakeElectron = {
        ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
        shell: { trashItem: async () => {} }
    };
    const flags = { extensionBusy: false };
    let listCalls = 0;
    let listGate = null;
    const stubCustomNodes = {
        list: async () => {
            listCalls += 1;
            if (listGate) await listGate;
            return { ok: true, items: [] };
        },
        nodesDir: (comfyRoot) => path.join(comfyRoot, 'ComfyUI', 'custom_nodes'),
        setEnabled: () => ({ ok: true }),
        invalidateList: () => {},
        forgetUpdates: () => {}
    };
    const stubEnvService = {
        runStreaming: async () => ({ code: 0, output: '' }),
        pipArgs: () => []
    };
    const stubChildRun = {
        run: async () => FULL,
        readRemoteUrl: () => ''
    };
    const stubGitMeta = { readGitMeta: async () => ({ fullHash: '' }) };

    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return fakeElectron;
        if (parent && parent.filename === SNAPSHOT_IPC) {
            if (request === '../custom-nodes-service.cjs') return stubCustomNodes;
            if (request === '../env-service.cjs') return stubEnvService;
            if (request === '../child-run.cjs') return stubChildRun;
            if (request === '../git-meta.cjs') return stubGitMeta;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    delete require.cache[SNAPSHOT_IPC];
    t.after(() => {
        Module._load = originalLoad;
        delete require.cache[SNAPSHOT_IPC];
    });

    const register = require(SNAPSHOT_IPC);
    register({
        sendLog: () => {},
        getSettings: () => ({ gitPath: 'git.exe', pythonPath: 'python.exe' }),
        getComfyDir: () => root,
        isComfyRunning: () => false,
        isKernelBusy: () => false,
        isEnvBusy: () => false,
        isExtensionBusy: () => flags.extensionBusy,
        isBackupBusy: () => false
    });

    const event = { sender: { isDestroyed: () => false, send: () => {} } };
    return {
        root,
        flags,
        event,
        register,
        handlers,
        getListCalls: () => listCalls,
        setListGate: (gate) => {
            listGate = gate;
        }
    };
}

test('snapshot-create refuses while the environment is mid-restore', async (t) => {
    const f = setup(t);
    const release = envSnapshot.markRestoring(f.root);
    t.after(release);
    const res = await f.handlers.get('snapshot-create')(f.event, {}, {});
    assert.equal(res.ok, false);
    assert.equal(res.code, 'RESTORING');
    assert.equal(f.getListCalls(), 0, 'a refused create must not scan the install');
});

test('snapshot-create refuses while an extension task is mutating the install', async (t) => {
    const f = setup(t);
    f.flags.extensionBusy = true;
    const res = await f.handlers.get('snapshot-create')(f.event, {}, {});
    assert.equal(res.ok, false);
    assert.equal(res.code, 'BUSY');
    assert.equal(f.getListCalls(), 0);
});

test('snapshot-create is single-flight and a pending create blocks restore', async (t) => {
    const f = setup(t);
    let releaseList;
    f.setListGate(
        new Promise((resolve) => {
            releaseList = resolve;
        })
    );
    const create = f.handlers.get('snapshot-create');
    const restore = f.handlers.get('snapshot-restore');

    const first = create(f.event, {}, { note: 'checkpoint' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(f.getListCalls(), 1);

    const second = await create(f.event, {}, {});
    assert.equal(second.ok, false);
    assert.equal(second.code, 'BUSY');

    const blockedRestore = await restore(f.event, {}, { file: 'snap-20261225-100000-abcd.json' });
    assert.equal(blockedRestore.ok, false);
    assert.equal(blockedRestore.code, 'BUSY');
    assert.equal(f.register.isRunning(), true);

    releaseList();
    const done = await first;
    assert.equal(done.ok, true);
    assert.ok(fs.existsSync(path.join(f.root, '.wosai', 'snapshots', done.file)));
    const parsed = envSnapshot.parseSnapshot(
        fs.readFileSync(path.join(f.root, '.wosai', 'snapshots', done.file), 'utf8')
    );
    assert.equal(parsed.note, 'checkpoint');
    assert.equal(f.register.isRunning(), false, 'the single-flight flag must be released');
});

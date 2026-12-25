'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { EventEmitter } = require('node:events');

function withMockedLoad(mocks, fn) {
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        const override = typeof mocks === 'function' ? mocks(request, parent) : mocks[request];
        if (override !== undefined) return override;
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        return fn();
    } finally {
        Module._load = originalLoad;
    }
}

function loadFresh(modulePath) {
    const abs = path.resolve(__dirname, modulePath);
    delete require.cache[abs];
    try {
        return require(abs);
    } finally {
        delete require.cache[abs];
    }
}

test('update-download claims its single-flight lock before awaiting network I/O', async () => {
    const handlers = new Map();
    let downloads = 0;
    const updateService = {
        STAGING_DIR: '.wosai-updates',
        resolveRelease: async () => {
            await new Promise((resolve) => setTimeout(resolve, 40));
            return {
                version: '9.9.9',
                official: true,
                signed: true,
                assets: [
                    {
                        name: 'WOSAI_Launcher_9.9.9.exe',
                        url: 'https://github.com/example/launcher/releases/download/v9.9.9/app.exe',
                        size: 1234,
                        sha256: 'a'.repeat(64)
                    }
                ]
            };
        },
        isNewer: () => true,
        pickAsset: (assets) => assets[0],
        isTrustedDownloadUrl: () => true,
        downloadAsset: async () => {
            downloads += 1;
            await new Promise((resolve) => setTimeout(resolve, 10));
            return { sha256: 'a'.repeat(64), verified: true };
        }
    };
    const fakeElectron = {
        ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
        app: { getVersion: () => '1.0.0' }
    };

    const mocks = { electron: fakeElectron, '../update-service.cjs': updateService };
    withMockedLoad(mocks, () => {
        // Both the module-level require and the lazy require('electron') inside
        // handlers must see the stub.
        const register = loadFresh('../electron/ipc/update.cjs');
        register({
            getLauncherDir: () => os.tmpdir(),
            sendLog: () => {},
            getMainWindow: () => null,
            getSettings: () => ({})
        });
    });
    const download = handlers.get('update-download');
    assert.ok(download);

    const [first, second] = await Promise.all([download({}), download({})]);
    const results = [first, second];
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.equal(results.filter((r) => r.code === 'BUSY').length, 1);
    assert.equal(downloads, 1, 'only one download may stream into the staged exe');

    // Lock is released even after failures, so the next attempt can proceed.
    const third = await download({});
    assert.equal(third.ok, true);
    assert.equal(downloads, 2);
});

test('kernel-sync-source does not hang when the write stream errors during backpressure', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-kernel-sync-'));
    const gitExe = path.join(root, 'git.exe');
    const pythonExe = path.join(root, 'python.exe');
    fs.writeFileSync(gitExe, '');
    fs.writeFileSync(pythonExe, '');
    const handlers = new Map();
    const fakeElectron = { ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) } };

    let streamErrorMode = true;
    const makeFakeStream = () => {
        const stream = new EventEmitter();
        stream.write = () => {
            if (streamErrorMode) setTimeout(() => stream.emit('error', new Error('disk full')), 5);
            return false;
        };
        stream.end = () => {};
        stream.destroy = () => {};
        return stream;
    };
    const netFetch = {
        raceFetch: async (urls) => {
            if (!streamErrorMode) throw new Error('second-call-reached-fetch');
            return {
                url: urls[0],
                response: {
                    body: {
                        [Symbol.asyncIterator]: async function* () {
                            yield Buffer.from([1, 2, 3]);
                        }
                    }
                }
            };
        }
    };

    const resolveMock = (request, parent) => {
        if (request === 'electron') return fakeElectron;
        if (request === '../net-fetch.cjs') return netFetch;
        if (request === 'fs' && parent && parent.filename.endsWith('kernel-upgrade.cjs')) {
            return { ...fs, createWriteStream: makeFakeStream };
        }
        return undefined;
    };
    withMockedLoad(resolveMock, () => {
        const register = loadFresh('../electron/ipc/kernel-upgrade.cjs');
        register({
            mergeWithSavedSettings: (s) => s || {},
            getComfyDir: () => root,
            describeEnvironment: () => ({ python: { executable: pythonExe }, git: { executable: gitExe } }),
            getLauncherDir: () => root,
            sendLog: () => {},
            getSettings: () => ({}),
            isComfyRunning: () => false,
            isEnvBusy: () => false,
            isBackupBusy: () => false
        });
    });
    const syncSource = handlers.get('kernel-sync-source');
    assert.ok(syncSource);

    const first = await withMockedLoad(resolveMock, () =>
        Promise.race([
            syncSource({}, 'master'),
            new Promise((_resolve, reject) =>
                setTimeout(() => reject(new Error('kernel-sync-source hung')), 2000)
            )
        ])
    );
    assert.equal(first.ok, false);
    assert.match(first.message, /disk full/);

    // kernelBusy must be released so the next call is not rejected with BUSY.
    streamErrorMode = false;
    const second = await withMockedLoad(resolveMock, () => syncSource({}, 'master'));
    assert.equal(second.code, 'SYNC_FAILED');
    assert.equal(second.message, 'second-call-reached-fetch');

    fs.rmSync(root, { recursive: true, force: true });
});

test('findFreePort never probes past port 65535', async () => {
    const originalConnect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (port) {
        if (port > 65535) throw new RangeError(`ERR_SOCKET_BAD_PORT: ${port}`);
        setImmediate(() => this.emit('connect'));
        return this;
    };
    try {
        const { findFreePort } = loadFresh('../electron/port-service.cjs');
        const result = await findFreePort(65534, 5);
        assert.equal(result.port, 0);
        assert.deepEqual(
            result.busy.map((entry) => entry.port),
            [65534, 65535]
        );
    } finally {
        net.Socket.prototype.connect = originalConnect;
    }
});

function loadMainQuitHarness(t) {
    // IPC modules capture ipcMain at require time, so each harness needs a fresh
    // module graph rather than sharing require.cache with the previous harness.
    const electronDir = path.resolve(__dirname, '../electron') + path.sep;
    for (const key of Object.keys(require.cache)) {
        if (key.startsWith(electronDir)) delete require.cache[key];
    }
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-quit-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));

    let busy = true;
    let floatDestroyed = 0;
    const events = new Map();
    const handlers = new Map();
    const state = { vetoes: 0, cleanExits: 0 };

    const fakeElectron = {
        app: {
            isPackaged: false,
            whenReady: () => ({ then: () => {} }),
            on: (event, cb) => events.set(event, cb),
            quit: () => {
                const event = {
                    prevented: false,
                    preventDefault() {
                        this.prevented = true;
                    }
                };
                events.get('before-quit')?.(event);
                if (event.prevented) {
                    state.vetoes += 1;
                    return false;
                }
                events.get('will-quit')?.();
                state.cleanExits += 1;
                return true;
            },
            getPath: () => root,
            getName: () => 'wosai-launcher',
            getVersion: () => '1.0.0'
        },
        BrowserWindow: class {
            constructor() {
                this.webContents = {
                    on() {},
                    send() {},
                    setWindowOpenHandler() {},
                    isDestroyed: () => false
                };
            }
            loadURL() {
                return { catch() {} };
            }
            loadFile() {
                return { catch() {} };
            }
            on() {}
            once() {}
            show() {}
            setBackgroundMaterial() {}
            isDestroyed() {
                return false;
            }
            static getAllWindows() {
                return [];
            }
        },
        ipcMain: {
            handle: (channel, fn) => {
                if (handlers.has(channel))
                    throw new Error(`Attempted to register a second handler for '${channel}'`);
                handlers.set(channel, fn);
            },
            on() {}
        },
        dialog: {},
        nativeTheme: { shouldUseDarkColors: true },
        shell: { openExternal() {}, openPath: async () => '' }
    };

    // comfyIpc doubles as an IPC registrar in ipc-index.cjs.
    const comfyRegistrar = () => {};
    comfyRegistrar.stopForQuit = async () => {};
    comfyRegistrar.isRunning = () => false;
    comfyRegistrar.getRuntimePort = () => null;

    withMockedLoad(
        {
            electron: fakeElectron,
            './wosai-service.cjs': {
                createWosaiService: () => ({
                    isBusy: () => busy,
                    update: async () => ({ success: false }),
                    getStatus: () => ({}),
                    isInstalling: async () => false,
                    directoryToOpen: async () => ''
                })
            },
            './float-window.cjs': {
                createFloatWindowController: () => ({
                    destroy: () => {
                        floatDestroyed += 1;
                    },
                    init() {},
                    sendComfyStatus() {}
                })
            },
            './ipc/comfy.cjs': comfyRegistrar
        },
        () => loadFresh('../electron/main.cjs')
    );

    return {
        app: fakeElectron.app,
        handlers,
        events,
        state,
        setBusy: (value) => {
            busy = value;
        },
        floatDestroyed: () => floatDestroyed
    };
}

test('quit is deferred while WOSAI nodes are busy and completes once the lock clears', async (t) => {
    const h = loadMainQuitHarness(t);

    // Direct app.quit() (e.g. from update-install) is vetoed while busy, but arms
    // the deferred retry instead of forgetting the user's intent.
    assert.equal(h.app.quit(), false);
    assert.equal(h.state.vetoes, 1);

    // A user-initiated quit must not destroy the float window before the gate.
    assert.equal(h.handlers.get('window-close-action')({}, { action: 'quit' }), true);
    assert.equal(h.floatDestroyed(), 0);
    assert.equal(h.state.cleanExits, 0);

    // While the lock is held the deferred quit only watches, without re-entering
    // before-quit or tearing anything down.
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal(h.state.vetoes, 1);
    assert.equal(h.state.cleanExits, 0);
    assert.equal(h.floatDestroyed(), 0);

    h.setBusy(false);
    const deadline = Date.now() + 3000;
    while (h.state.cleanExits === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(h.state.cleanExits, 1, 'quit should complete automatically after busy clears');
    assert.equal(h.floatDestroyed(), 0, 'no teardown happened while the exit was deferred');
});

test('deferred quit falls through after the 60s grace period instead of hanging forever', async (t) => {
    const h = loadMainQuitHarness(t);
    assert.equal(h.app.quit(), false);
    assert.equal(h.state.vetoes, 1);

    const realNow = Date.now;
    Date.now = () => realNow() + 61_000;
    try {
        const deadline = realNow() + 3000;
        while (h.state.cleanExits === 0 && realNow() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
    } finally {
        Date.now = realNow;
    }
    assert.equal(h.state.cleanExits, 1, 'quit should fall through once the grace period expires');
    assert.equal(h.state.vetoes, 1, 'the fallback quit must not be vetoed again');
});

test('formatLogTime matches zh-CN 24-hour toLocaleTimeString output', () => {
    const ts = require('typescript');
    const source = fs.readFileSync(path.resolve(__dirname, '../hooks/useLogs.ts'), 'utf8');
    const js = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText;
    const mod = { exports: {} };
    withMockedLoad(
        {
            react: {
                useCallback: (f) => f,
                useEffect: () => {},
                useRef: () => ({ current: 0 }),
                useState: () => [[], () => {}]
            }
        },
        () => {
            new Function('exports', 'require', 'module', js)(mod.exports, require, mod);
        }
    );
    const { formatLogTime } = mod.exports;
    assert.equal(typeof formatLogTime, 'function');
    const samples = [0, 9, 12, 23].flatMap((hour) =>
        [0, 7, 59].map((minute) => new Date(2026, 5, 15, hour, minute, 42).getTime())
    );
    for (const sample of samples) {
        assert.equal(
            formatLogTime(sample),
            new Date(sample).toLocaleTimeString('zh-CN', { hour12: false }),
            `timestamp mismatch at ${new Date(sample).toISOString()}`
        );
    }
});

test('addLogEntries stamps entries through formatLogTime, not toLocaleTimeString', () => {
    const ts = require('typescript');
    const source = fs.readFileSync(path.resolve(__dirname, '../hooks/useLogs.ts'), 'utf8');
    // Guard the wiring itself: an exported helper plus a passing equivalence test
    // still leaves the hot path on the slow ICU call if the call site is missed.
    const callSites = source
        .split('\n')
        .filter((line) => !line.trim().startsWith('//') && line.includes('toLocaleTimeString'));
    assert.deepEqual(callSites, [], 'useLogs.ts must not call toLocaleTimeString on the hot path');

    const js = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText;
    const mod = { exports: {} };
    let captured = null;
    withMockedLoad(
        {
            react: {
                useCallback: (f) => f,
                useEffect: () => {},
                useRef: () => ({ current: 0 }),
                useState: (initial) => [initial, (updater) => (captured = updater([]))]
            }
        },
        () => {
            new Function('exports', 'require', 'module', js)(mod.exports, require, mod);
        }
    );
    const sample = new Date(2026, 5, 15, 9, 7, 42).getTime();
    const { formatLogTime, useLogs } = mod.exports;
    const { addLogEntries } = useLogs();
    addLogEntries([{ message: 'probe', type: 'info', ts: sample }]);
    assert.ok(Array.isArray(captured) && captured.length === 1, 'entry should reach setLogs');
    assert.equal(captured[0].timestamp, formatLogTime(sample));
    assert.equal(captured[0].message, 'probe');
});

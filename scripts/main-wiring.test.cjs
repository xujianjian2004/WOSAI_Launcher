const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const contract = require('../electron/ipc-contract.cjs');

/**
 * main.cjs and the ipc modules are plain CommonJS, so the whole entry point can
 * be required against a fake electron. That keeps the channel surface in sync
 * with what preload calls, without launching a window.
 */
function loadMain() {
    const handlers = new Map();
    const app = {
        isPackaged: false,
        whenReady: () => ({ then: () => {} }),
        on() {},
        quit() {},
        getPath: () => path.join(process.cwd(), '.cache', 'wiring-test'),
        getName: () => 'wosai-launcher'
    };
    const BrowserWindow = class {
        constructor() {
            this.webContents = { on() {}, send() {}, setWindowOpenHandler() {} };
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
    };
    // Electron throws on a second handler for the same channel; the stub has to
    // do the same or a duplicated registration would pass unnoticed.
    const ipcMain = {
        handle: (channel, fn) => {
            if (handlers.has(channel))
                throw new Error(`Attempted to register a second handler for '${channel}'`);
            handlers.set(channel, fn);
        },
        on() {}
    };

    const original = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') {
            return {
                app,
                BrowserWindow,
                ipcMain,
                dialog: {},
                nativeTheme: { shouldUseDarkColors: true },
                shell: { openExternal() {}, openPath: async () => '' }
            };
        }
        return original.call(this, request, parent, isMain);
    };
    try {
        require('../electron/main.cjs');
    } finally {
        Module._load = original;
    }
    return handlers;
}

// Requiring main registers on the stub ipcMain, so it runs exactly once.
let cachedHandlers = null;
function getHandlers() {
    if (!cachedHandlers) cachedHandlers = loadMain();
    return cachedHandlers;
}

/**
 * Load a preload file against a fake electron and capture the object it
 * exposes as `electronAPI`. Exercises the real generator, not a re-declaration.
 */
function loadPreload(file = '../electron/preload.cjs') {
    let exposed = null;
    const listeners = new Map();
    const ipcRenderer = {
        invoke: (channel, ...args) => ({ __channel: channel, args }),
        on: (channel, cb) => {
            listeners.set(channel, cb);
        },
        removeListener: (channel) => {
            listeners.delete(channel);
        }
    };
    const original = Module._load;
    Module._load = function (request) {
        if (request === 'electron') {
            return {
                contextBridge: {
                    exposeInMainWorld: (name, api) => {
                        if (name === 'electronAPI') exposed = api;
                    }
                },
                ipcRenderer
            };
        }
        return original.apply(this, arguments);
    };
    try {
        // Fresh copy per run: the module caches nothing, but delete keeps the
        // require graph honest if preload ever gains state.
        delete require.cache[require.resolve(file)];
        require(file);
    } finally {
        Module._load = original;
    }
    if (!exposed) throw new Error('preload did not expose electronAPI');
    return exposed;
}

test('every invoke channel in the contract has a handler in main', () => {
    const channels = contract.invokeChannels();
    assert.ok(channels.length >= 80, `expected the full IPC surface, got ${channels.length}`);
    const handlers = getHandlers();
    const missing = channels.filter((channel) => !handlers.has(channel));
    assert.deepStrictEqual(missing, [], `unhandled channels: ${missing.join(', ')}`);
});

test('main registers no handler missing from the contract', () => {
    // The other direction: a handler nobody can reach is dead weight or a typo
    // that silently broke its caller.
    const declared = new Set([...contract.invokeChannels(), ...contract.eventChannels()]);
    const handlers = getHandlers();
    const orphans = [...handlers.keys()].filter((channel) => !declared.has(channel));
    assert.deepStrictEqual(orphans, [], `handlers not in contract: ${orphans.join(', ')}`);
});

test('the renderer only listens to channels main actually sends', () => {
    const listened = contract.eventChannels();
    const sent = new Set();
    const sources = [
        ...fs
            .readdirSync(path.join(__dirname, '../electron'))
            .filter((file) => file.endsWith('.cjs'))
            .map((file) => `../electron/${file}`),
        ...fs.readdirSync(path.join(__dirname, '../electron/ipc')).map((file) => `../electron/ipc/${file}`)
    ];
    for (const file of sources) {
        const text = fs.readFileSync(path.join(__dirname, file), 'utf8');
        for (const match of text.matchAll(/\.send\('([^']+)'/g)) sent.add(match[1]);
    }
    for (const channel of listened) {
        assert.ok(sent.has(channel), `main never sends "${channel}" that the contract listens to`);
    }
});

test('preload exposes exactly the contract surface', () => {
    const api = loadPreload();
    const expected = [
        ...Object.keys(contract.INVOKE_METHODS),
        ...Object.keys(contract.EVENTS).filter((name) => !name.startsWith('_')),
        'onLog',
        'removeLogListener'
    ];
    const missing = expected.filter((name) => typeof api[name] !== 'function');
    assert.deepStrictEqual(missing, [], `preload missing methods: ${missing.join(', ')}`);
    const extras = Object.keys(api).filter((name) => !expected.includes(name));
    assert.deepStrictEqual(extras, [], `preload methods not in contract: ${extras.join(', ')}`);
});

test('generated invoke methods forward to their contract channel', () => {
    const api = loadPreload();
    for (const [method, channel] of Object.entries(contract.INVOKE_METHODS)) {
        const call = api[method]('a', 'b');
        assert.strictEqual(call.__channel, channel, `${method} must invoke ${channel}`);
        assert.deepStrictEqual(call.args, ['a', 'b'], `${method} must pass arguments through`);
    }
});

test('generated event methods subscribe and unsubscribe', () => {
    const api = loadPreload();
    let received = null;
    for (const [method] of Object.entries(contract.EVENTS)) {
        if (method.startsWith('_')) continue;
        let unsubscribed = false;
        const off = api[method]((payload) => {
            received = payload;
        });
        assert.strictEqual(typeof off, 'function', `${method} must return an unsubscribe`);
        off();
        assert.ok(!unsubscribed);
        unsubscribed = true;
    }
    assert.strictEqual(received, null); // no listener was ever fired by the stub
});

test('handlers backed by module state can be invoked without throwing', () => {
    // These four touch state that lives outside a single call (the running pip
    // task, the backup job, the extension task). A missing declaration here is
    // invisible to a registration check and shows up as a dead button.
    const handlers = getHandlers();
    const status = handlers.get('custom-node-install-status')();
    assert.strictEqual(typeof status.busy, 'boolean');
    assert.doesNotThrow(() => handlers.get('backup-cancel')());
    assert.doesNotThrow(() => handlers.get('env-task-cancel')());
});

// ── packaged preload (sandbox) guards ───────────────────────────────────────
// Electron's default renderer sandbox gives preload scripts a require that
// only resolves 'electron' + a few builtins. A relative require kills the
// whole bridge silently: the UI renders, every window.electronAPI?.call is
// skipped, and nothing is ever detected. The bundle exists precisely to avoid
// that; these tests keep it honest.

test('the committed preload bundle is fresh', () => {
    const { renderBundle, outPath } = require('./build-preload.cjs');
    const onDisk = fs.readFileSync(outPath, 'utf8');
    assert.strictEqual(onDisk, renderBundle(), 'preload.bundle.cjs is stale — run: npm run build:preload');
});

test('the bundle requires nothing but electron (sandbox-safe)', () => {
    const { outPath } = require('./build-preload.cjs');
    const source = fs.readFileSync(outPath, 'utf8');
    const requires = [...source.matchAll(/require\((['"])(.*?)\1\)/g)]
        .map((m) => m[2])
        // the inlined contract body contains no runtime requires; anything
        // besides 'electron' means the bundle is no longer self-contained.
        .filter((target) => target !== 'electron');
    assert.deepStrictEqual(
        requires,
        [],
        `bundle must not require local modules; found: ${requires.join(', ')}`
    );
});

test('the bundle exposes the same electronAPI surface as the source preload', () => {
    const api = loadPreload('../electron/preload.bundle.cjs');
    const expected = [
        ...Object.keys(contract.INVOKE_METHODS),
        ...Object.keys(contract.EVENTS).filter((name) => !name.startsWith('_')),
        'onLog',
        'removeLogListener'
    ];
    const missing = expected.filter((name) => typeof api[name] !== 'function');
    assert.deepStrictEqual(missing, [], `bundle missing methods: ${missing.join(', ')}`);
    const extras = Object.keys(api).filter((name) => !expected.includes(name));
    assert.deepStrictEqual(extras, [], `bundle extra methods: ${extras.join(', ')}`);
});

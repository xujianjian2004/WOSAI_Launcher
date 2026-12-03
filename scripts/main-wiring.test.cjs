const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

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
        getName: () => 'wosai-launcher',
    };
    const BrowserWindow = class {
        constructor() { this.webContents = { on() {}, send() {}, setWindowOpenHandler() {} }; }
        loadURL() { return { catch() {} }; }
        loadFile() { return { catch() {} }; }
        on() {}
        isDestroyed() { return false; }
        static getAllWindows() { return []; }
    };
    // Electron throws on a second handler for the same channel; the stub has to
    // do the same or a duplicated registration would pass unnoticed.
    const ipcMain = {
        handle: (channel, fn) => {
            if (handlers.has(channel)) throw new Error(`Attempted to register a second handler for '${channel}'`);
            handlers.set(channel, fn);
        },
        on() {},
    };

    const original = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') {
            return {
                app, BrowserWindow, ipcMain, dialog: {},
                nativeTheme: { shouldUseDarkColors: true },
                shell: { openExternal() {}, openPath: async () => '' },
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

test('every channel preload invokes has a handler in main', () => {
    const preload = fs.readFileSync(path.join(__dirname, '../electron/preload.cjs'), 'utf8');
    const invoked = [...preload.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map(match => match[1]);
    assert.ok(invoked.length > 40, 'expected preload to invoke the full IPC surface');

    const handlers = loadMain();
    const missing = invoked.filter(channel => !handlers.has(channel));
    assert.deepStrictEqual(missing, [], `unhandled channels: ${missing.join(', ')}`);
});

test('the renderer only listens to channels main actually sends', () => {
    const preload = fs.readFileSync(path.join(__dirname, '../electron/preload.cjs'), 'utf8');
    const listened = [...preload.matchAll(/ipcRenderer\.on\('([^']+)'/g)].map(match => match[1]);
    const sent = new Set();
    const sources = ['../electron/main.cjs',
        ...fs.readdirSync(path.join(__dirname, '../electron/ipc')).map(file => `../electron/ipc/${file}`)];
    for (const file of sources) {
        const text = fs.readFileSync(path.join(__dirname, file), 'utf8');
        for (const match of text.matchAll(/\.send\('([^']+)'/g)) sent.add(match[1]);
    }
    for (const channel of listened) {
        assert.ok(sent.has(channel), `main never sends "${channel}" that preload listens to`);
    }
});

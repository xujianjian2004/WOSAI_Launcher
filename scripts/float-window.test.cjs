'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

function loadController(options = {}) {
    const instances = [];
    const sentToMain = [];
    const restored = { flag: false };
    const events = new Map();
    class FakeBrowserWindow {
        constructor(options) {
            this.options = options;
            this.bounds = {
                x: options.x ?? 0,
                y: options.y ?? 0,
                width: options.width,
                height: options.height
            };
            this.destroyed = false;
            this.visible = false;
            this.loaded = null;
            this.handlers = new Map();
            this.webContents = {
                sent: [],
                destroyed: false,
                isDestroyed() {
                    return this.destroyed;
                },
                send: (channel, payload) => this.webContents.sent.push({ channel, payload }),
                setWindowOpenHandler(fn) {
                    this.openHandler = fn;
                },
                on() {}
            };
            instances.push(this);
        }
        loadURL(url) {
            this.loaded = { url };
            return Promise.resolve();
        }
        loadFile(file, options) {
            this.loaded = { file, options };
            return Promise.resolve();
        }
        setAlwaysOnTop() {}
        setVisibleOnAllWorkspaces() {}
        on(event, fn) {
            if (!this.handlers.has(event)) this.handlers.set(event, []);
            this.handlers.get(event).push(fn);
        }
        once(event, fn) {
            this.on(event, fn);
        }
        showInactive() {
            this.visible = true;
        }
        getPosition() {
            return [this.bounds.x, this.bounds.y];
        }
        getBounds() {
            return { ...this.bounds };
        }
        setBounds(next) {
            this.bounds = { ...next };
        }
        isDestroyed() {
            return this.destroyed;
        }
        destroy() {
            this.destroyed = true;
        }
    }
    const display = { workArea: { x: 0, y: 0, width: 1920, height: 1080 } };
    const fakeElectron = {
        BrowserWindow: FakeBrowserWindow,
        screen: {
            getAllDisplays: () => [display],
            getPrimaryDisplay: () => display,
            getDisplayMatching: () => display
        }
    };
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return fakeElectron;
        return originalLoad.call(this, request, parent, isMain);
    };
    const file = path.resolve(__dirname, '../electron/float-window.cjs');
    delete require.cache[file];
    let controller;
    try {
        const { createFloatWindowController } = require(file);
        const config = { floatPosition: { x: 120, y: 140 } };
        const mainWindow = {
            webContents: {
                isDestroyed: () => false,
                send: (channel, payload) => sentToMain.push({ channel, payload })
            },
            isDestroyed: () => false,
            isMinimized: () => true,
            restore: () => {
                restored.flag = true;
            },
            show() {},
            focus() {
                events.set('focused', true);
            }
        };
        controller = createFloatWindowController({
            app: { isPackaged: options.packaged === true },
            getMainWindow: () => mainWindow,
            readWindowConfig: () => config,
            updateWindowConfig: (patch) => Object.assign(config, patch),
            isQuitting: () => false
        });
        controller._config = config;
    } finally {
        Module._load = originalLoad;
        delete require.cache[file];
    }
    return { controller, instances, sentToMain, restored, events };
}

test('float window opens by default, sanitizes task sync and persists close', () => {
    const { controller, instances, sentToMain } = loadController();
    controller.init();
    assert.equal(instances.length, 1);
    const win = instances[0];
    assert.equal(win.options.frame, false);
    assert.equal(win.options.transparent, true);
    assert.equal(win.options.alwaysOnTop, true);
    assert.equal(win.options.skipTaskbar, true);
    assert.equal(win.options.x, 120);
    assert.equal(win.options.y, 140);
    assert.match(win.loaded.url, /\/index\.html\?float=1$/);

    // ready-to-show reveals the window without stealing focus and flushes state.
    win.handlers.get('ready-to-show')[0]();
    assert.equal(win.visible, true);

    controller.sync({
        tasks: [
            {
                id: 'ext:update',
                kind: 'extension',
                label: 'update',
                percent: 140,
                state: 'running',
                startedAt: 1
            },
            { id: 'weird', kind: 'bogus', label: '', percent: null, state: 'weird' },
            { id: '', kind: 'env' }
        ],
        themeId: 'sunset',
        language: 'zh'
    });
    const state = controller.getState();
    assert.equal(state.tasks.length, 2);
    assert.equal(state.tasks[0].percent, 100);
    assert.equal(state.tasks[1].kind, 'env');
    assert.equal(state.tasks[1].state, 'running');
    assert.equal(state.themeId, 'sunset');
    assert.equal(state.language, 'zh');
    const pushed = win.webContents.sent.filter((entry) => entry.channel === 'float-sync').at(-1);
    assert.equal(pushed.payload.tasks.length, 2);

    controller.sendComfyStatus({ phase: 'running', port: 8188, pid: 99 });
    assert.equal(controller.getState().comfyStatus.port, 8188);

    controller.setEnabled(false);
    assert.equal(win.destroyed, true);
    assert.deepEqual(sentToMain.at(-1), {
        channel: 'float-window-state',
        payload: { enabled: false }
    });
    assert.equal(controller.getState().enabled, false);

    controller.setEnabled(true);
    assert.equal(instances.length, 2);
});

test('packaged float window loads the renderer bundled inside the app package', () => {
    const { controller, instances } = loadController({ packaged: true });
    controller.init();
    const win = instances[0];
    assert.equal(path.resolve(win.loaded.file), path.resolve(__dirname, '../dist/index.html'));
    assert.deepEqual(win.loaded.options, { query: { float: '1' } });
});

test('float window resize keeps bottom edge and focusMain restores a minimized main window', () => {
    const { controller, instances, restored, events } = loadController();
    controller.init();
    const win = instances[0];
    controller.resize(9999);
    assert.equal(win.bounds.height, 600);
    // bottom is kept: 140 + 120 = 260 -> y becomes 260 - 600 = -340, clamped inside work area.
    assert.ok(win.bounds.y >= 8);
    assert.ok(win.bounds.y + win.bounds.height <= 1080);

    controller.resize(10);
    assert.equal(win.bounds.height, 56);

    controller.focusMain();
    assert.equal(restored.flag, true);
    assert.equal(events.get('focused'), true);
    controller.destroy();
    assert.equal(win.destroyed, true);
});

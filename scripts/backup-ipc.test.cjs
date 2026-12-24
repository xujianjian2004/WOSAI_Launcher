'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('module');

function setup(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-backup-ipc-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const envRoot = path.join(dir, 'ComfyUI-Installs', 'ComfyUI');
    const launcherDir = path.join(dir, 'launcher');
    fs.mkdirSync(envRoot, { recursive: true });
    fs.mkdirSync(launcherDir, { recursive: true });
    const pythonExe = path.join(envRoot, 'python.exe');
    fs.writeFileSync(pythonExe, '', 'utf8');

    const handlers = new Map();
    const fakeElectron = { ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) }, shell: {} };
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return fakeElectron;
        return originalLoad.call(this, request, parent, isMain);
    };
    const file = path.resolve(__dirname, '../electron/ipc/backup.cjs');
    delete require.cache[file];
    t.after(() => {
        Module._load = originalLoad;
        delete require.cache[file];
    });

    require(file)({
        sendLog: () => {},
        resolvePythonForSettings: () => ({ pythonExe, pythonReady: true }),
        getLauncherDir: () => launcherDir,
        isEnvBusy: () => false
    });
    return { handlers, envRoot, launcherDir };
}

test('backup-run rejects target equal to the environment root (no self-copy)', async (t) => {
    const { handlers, envRoot } = setup(t);
    const run = handlers.get('backup-run');
    for (const mode of ['backup', 'restore', 'migrate']) {
        const res = await run({}, {}, { mode, target: envRoot, safetyBackup: false });
        assert.equal(res.ok, false, `mode ${mode} must be refused`);
        assert.equal(res.code, 'PATH_OVERLAP');
    }
});

test('backup-history-clear works on a fresh install without launcher-data directory', async (t) => {
    const { handlers, launcherDir } = setup(t);
    const historyDir = path.join(launcherDir, 'launcher-data');
    assert.equal(fs.existsSync(historyDir), false);
    const res = handlers.get('backup-history-clear')({});
    assert.equal(res.ok, true);
    assert.equal(fs.readFileSync(path.join(historyDir, 'backup-history.json'), 'utf8'), '[]');
    assert.deepEqual(handlers.get('backup-history')({}).items, []);
});

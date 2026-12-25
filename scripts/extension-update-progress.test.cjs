'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('module');
const { execFileSync } = require('node:child_process');

function git(cwd, ...args) {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function setupFixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-ext-update-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const remote = path.join(dir, 'remote.git');
    const work = path.join(dir, 'work');
    const comfyRoot = path.join(dir, 'ComfyUI');
    const nodesRoot = path.join(comfyRoot, 'ComfyUI', 'custom_nodes');
    const target = path.join(nodesRoot, 'Plug');

    git(dir, 'init', '--bare', '-b', 'main', remote);
    git(dir, 'init', '-b', 'main', work);
    git(work, 'config', 'user.email', 'test@example.com');
    git(work, 'config', 'user.name', 'Test');
    fs.writeFileSync(path.join(work, 'node.py'), 'VERSION = 1\n');
    git(work, 'add', '.');
    git(work, 'commit', '-m', 'initial');
    git(work, 'remote', 'add', 'origin', remote);
    git(work, 'push', '-u', 'origin', 'main');

    fs.mkdirSync(nodesRoot, { recursive: true });
    git(dir, 'clone', remote, target);

    const handlers = new Map();
    const fakeElectron = { ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) } };
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'electron') return fakeElectron;
        return originalLoad.call(this, request, parent, isMain);
    };
    const ipcFile = path.resolve(__dirname, '../electron/ipc/custom-nodes.cjs');
    for (const key of Object.keys(require.cache)) {
        if (key.endsWith('custom-nodes.cjs') || key.endsWith('custom-nodes-service.cjs')) {
            delete require.cache[key];
        }
    }
    delete require.cache[ipcFile];
    t.after(() => {
        Module._load = originalLoad;
        delete require.cache[ipcFile];
    });

    const logs = [];
    const register = require(ipcFile);
    register({
        sendLog: (line) => logs.push(line),
        getSettings: () => ({ gitPath: 'git', pythonPath: '' }),
        getComfyDir: () => comfyRoot,
        wosaiService: { getStatus: () => ({}), update: async () => ({ ok: true }) },
        isComfyRunning: () => false,
        isKernelBusy: () => false,
        isExtensionBusy: () => false
    });

    return {
        dir,
        work,
        comfyRoot,
        target,
        logs,
        update: handlers.get('custom-node-update')
    };
}

function pushChange(work, version) {
    fs.writeFileSync(path.join(work, 'node.py'), `VERSION = ${version}\n`);
    git(work, 'add', '.');
    git(work, 'commit', '-m', `release ${version}`);
    git(work, 'push', 'origin', 'main');
}

function makeSender() {
    return {
        destroyed: false,
        sent: [],
        isDestroyed() {
            return this.destroyed;
        },
        send(channel, payload) {
            this.sent.push({ channel, payload });
        }
    };
}

test('plugin update keeps running after the page/renderer goes away', async (t) => {
    const fixture = setupFixture(t);
    pushChange(fixture.work, 2);
    const sender = makeSender();
    sender.send = function send(channel, payload) {
        this.sent.push({ channel, payload });
        // Simulate leaving the page (or closing the window) right after the
        // first progress event: the update must still finish in the main process.
        this.destroyed = true;
    };
    const event = { sender };

    const result = await fixture.update(event, {}, 'Plug');
    assert.equal(result.ok, true);
    assert.equal(result.changed, true);
    assert.equal(fs.readFileSync(path.join(fixture.target, 'node.py'), 'utf8').trim(), 'VERSION = 2');
    assert.equal(sender.sent.length, 1, 'no further events are sent to the destroyed renderer');
    assert.equal(sender.sent[0].channel, 'extension-update-progress');
});

test('plugin update streams progress to the background dock until done', async (t) => {
    const fixture = setupFixture(t);
    pushChange(fixture.work, 3);
    const sender = makeSender();

    const result = await fixture.update({ sender }, {}, 'Plug');
    assert.equal(result.ok, true);
    assert.equal(result.changed, true);
    const events = sender.sent
        .filter((entry) => entry.channel === 'extension-update-progress')
        .map((entry) => entry.payload);
    const stages = events.map((e) => e.stage);
    assert.ok(stages.includes('prepare'));
    assert.ok(stages.includes('git'));
    assert.ok(stages.includes('deps'));
    assert.equal(stages.at(-1), 'done');
    assert.equal(events.at(-1).percent, 100);
    assert.equal(events.at(-1).ok, true);
    assert.equal(events[0].mode, 'single');
    assert.equal(events[0].dirName, 'Plug');
    assert.equal(new Set(events.map((e) => e.taskId)).size, 1);

    // Task lock released: a second update runs and reports "already up to date".
    const second = await fixture.update({ sender: makeSender() }, {}, 'Plug');
    assert.equal(second.ok, true);
    assert.equal(second.changed, false);
});

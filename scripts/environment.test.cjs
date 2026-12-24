'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fsSync = require('fs');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const vm = require('vm');

const env = require('../electron/environment.cjs');

async function fixture(t, layout) {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'vlauncher-env-'));
    t.after(() => fs.rm(base, { recursive: true, force: true }));

    // Install root is itself named "ComfyUI", like ComfyUI Desktop installs.
    // This makes the parent directory appear to contain a "ComfyUI" folder too.
    const root = path.join(base, 'ComfyUI-Installs', 'ComfyUI');
    const source = path.join(root, 'ComfyUI');
    await fs.mkdir(path.join(source, 'custom_nodes'), { recursive: true });
    await fs.mkdir(path.join(source, 'comfy_api', 'latest'), { recursive: true });
    await fs.writeFile(path.join(source, 'main.py'), '# fixture\n', 'utf8');
    await fs.writeFile(path.join(source, 'nodes.py'), '# fixture\n', 'utf8');
    await fs.writeFile(path.join(source, 'comfy_api', 'latest', '__init__.py'), '', 'utf8');

    if (layout === 'desktop') {
        await fs.mkdir(path.join(root, 'standalone-env', 'Scripts'), { recursive: true });
        await fs.writeFile(path.join(root, 'standalone-env', 'python.exe'), '', 'utf8');
    } else if (layout === 'portable') {
        await fs.mkdir(path.join(root, 'python_embeded'), { recursive: true });
        await fs.writeFile(path.join(root, 'python_embeded', 'python.exe'), '', 'utf8');
    } else if (layout === 'huishi') {
        // 秋枼 / 绘世启动器: full CPython in python/, bundled git in git/.
        await fs.mkdir(path.join(root, 'python', 'Scripts'), { recursive: true });
        await fs.writeFile(path.join(root, 'python', 'python.exe'), '', 'utf8');
        await fs.mkdir(path.join(root, 'git', 'cmd'), { recursive: true });
        await fs.writeFile(path.join(root, 'git', 'cmd', 'git.exe'), '', 'utf8');
    }

    return { base, root, source };
}

test('desktop install root is detected despite a colliding parent folder name', async (t) => {
    const { base, root } = await fixture(t, 'desktop');
    const launcherDir = root; // exe placed in the install root

    assert.equal(env.looksLikeComfyRoot(path.join(base, 'ComfyUI-Installs'), fsSync), false);
    assert.equal(env.looksLikeComfyRoot(root, fsSync), true);
    assert.equal(env.resolveComfyDir(launcherDir, '', fsSync), root);
    assert.equal(env.detectLayout(root, fsSync), env.LAYOUT.DESKTOP);
});

test('launcher in a subfolder and configured root both resolve correctly', async (t) => {
    const { root } = await fixture(t, 'desktop');
    assert.equal(env.resolveComfyDir(path.join(root, '.launcher'), '', fsSync), root);

    const elsewhere = path.join(os.tmpdir(), 'vlauncher-other-location');
    assert.equal(env.resolveComfyDir(elsewhere, root, fsSync), root);

    // Selecting the source folder instead of the install root is normalized.
    assert.equal(env.resolveComfyDir(elsewhere, path.join(root, 'ComfyUI'), fsSync), root);
});

test('Python prefers the desktop virtualenv, then standalone-env, then portable', async (t) => {
    const { root, source } = await fixture(t, 'desktop');
    const standalone = path.join(root, 'standalone-env', 'python.exe');

    assert.equal(env.resolvePython(root, {}, fsSync).executable, standalone);
    assert.equal(env.resolvePython(root, {}, fsSync).source, 'desktop-standalone');

    const venvPython = path.join(source, '.venv', 'Scripts', 'python.exe');
    await fs.mkdir(path.dirname(venvPython), { recursive: true });
    await fs.writeFile(venvPython, '', 'utf8');

    const resolved = env.resolvePython(root, {}, fsSync);
    assert.equal(resolved.executable, venvPython);
    assert.equal(resolved.source, 'desktop-venv');
    assert.equal(resolved.venv, path.join(source, '.venv'));
    assert.equal(resolved.pythonHome, ''); // a venv must not inherit PYTHONHOME

    const custom = path.join(root, 'custom-python.exe');
    assert.equal(env.resolvePython(root, { pythonPath: custom }, fsSync).executable, custom);
});

test('Git falls back to PATH when the install has no bundled git', async (t) => {
    const { root } = await fixture(t, 'desktop');
    const fakeBin = path.join(root, 'fake-bin');
    await fs.mkdir(fakeBin, { recursive: true });
    const fakeGit = path.join(fakeBin, 'git.exe');
    await fs.writeFile(fakeGit, '', 'utf8');

    const fakeEnv = { PATH: `${fakeBin}${path.delimiter}${process.env.PATH || ''}` };
    assert.equal(env.resolveGit(root, {}, fsSync, fakeEnv).executable, fakeGit);
    assert.equal(env.resolveGit(root, {}, fsSync, fakeEnv).source, 'system');
    assert.equal(env.resolveGit(root, {}, fsSync, { PATH: '' }).executable, '');

    const custom = path.join(root, 'my-git.exe');
    assert.equal(env.resolveGit(root, { gitPath: custom }, fsSync, { PATH: '' }).executable, custom);
});

test('main.cjs resolves a desktop install with standalone-env and system git', async (t) => {
    const { root } = await fixture(t, 'desktop');
    const mainSource = await fs.readFile(path.resolve('electron/main.cjs'), 'utf8');
    const electron = {
        app: { isPackaged: false, getPath: () => '', on() {}, whenReady: () => ({ then() {} }) },
        ipcMain: { handle() {} }
    };
    const context = {
        module: { exports: {} },
        __dirname: path.join(root, 'launcher', 'electron'),
        process: { platform: process.platform, env: { ...process.env } },
        console: { log() {}, warn() {}, error() {} },
        require: (name) => {
            if (name === 'electron') return electron;
            // Path resolution is all this test needs from main.cjs; the IPC modules
            // bind to the real ipcMain, so they are stubbed out.
            if (name.startsWith('./ipc/'))
                return Object.assign(() => {}, { isRunning: () => false, stopForQuit: () => false });
            if (name === './ipc-index.cjs')
                return { bootstrapIpc: () => ({ psBridgeService: { isBusy: () => false } }) };
            if (name.startsWith('./')) return require(path.resolve('electron', name));
            return require(name);
        }
    };
    vm.runInNewContext(mainSource + '\nmodule.exports = { getComfyDir, describeEnvironment };', context);
    const { getComfyDir, describeEnvironment } = context.module.exports;

    assert.equal(getComfyDir(), root);
    // A configured source folder is normalized to the install root too.
    assert.equal(getComfyDir({ comfyDir: path.join(root, 'ComfyUI') }), root);
    const info = describeEnvironment(getComfyDir(), {});
    assert.equal(info.layout, env.LAYOUT.DESKTOP);
    assert.equal(info.python.executable, path.join(root, 'standalone-env', 'python.exe'));
    assert.equal(info.python.source, 'desktop-standalone');
});

test('portable package resolves python_embeded, bundled git and the portable layout', async (t) => {
    const { base, root } = await fixture(t, 'portable');
    await fs.mkdir(path.join(root, 'git', 'cmd'), { recursive: true });
    await fs.writeFile(path.join(root, 'git', 'cmd', 'git.exe'), '', 'utf8');

    const launcherDir = path.join(root, 'launcher');
    assert.equal(env.resolveComfyDir(launcherDir, '', fsSync), root);
    assert.equal(env.detectLayout(root, fsSync), env.LAYOUT.PORTABLE);
    assert.equal(env.looksLikeComfyRoot(path.join(base, 'ComfyUI-Installs'), fsSync), false);

    const python = env.resolvePython(root, {}, fsSync);
    assert.equal(python.executable, path.join(root, 'python_embeded', 'python.exe'));
    assert.equal(python.source, 'portable');
    assert.equal(python.pythonHome, path.join(root, 'python_embeded'));

    const git = env.resolveGit(root, {}, fsSync, { PATH: '' });
    assert.equal(git.executable, path.join(root, 'git', 'cmd', 'git.exe'));
    assert.equal(git.source, 'portable');

    const described = env.describe(root, {}, fsSync, { PATH: '' });
    assert.equal(described.layout, env.LAYOUT.PORTABLE);
    assert.equal(described.python.source, 'portable');
});

test('秋枼 / 绘世 launcher root resolves python/ and the bundled git', async (t) => {
    const { root } = await fixture(t, 'huishi');

    assert.equal(env.detectLayout(root, fsSync), env.LAYOUT.HUISHI);

    const python = env.resolvePython(root, {}, fsSync);
    assert.equal(python.executable, path.join(root, 'python', 'python.exe'));
    assert.equal(python.source, 'huishi');
    // A full CPython install must not inherit PYTHONHOME (unlike python_embeded).
    assert.equal(python.pythonHome, '');
    assert.equal(python.venv, '');

    const git = env.resolveGit(root, {}, fsSync, { PATH: '' });
    assert.equal(git.executable, path.join(root, 'git', 'cmd', 'git.exe'));

    // Selecting H:\ComfyUI\ComfyUI (the source folder) normalises to the root.
    assert.equal(env.resolveComfyDir(path.join(root, '..'), path.join(root, 'ComfyUI'), fsSync), root);
});

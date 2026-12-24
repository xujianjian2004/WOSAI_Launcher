const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const installer = require('../electron/comfy-installer.cjs');

function tempDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-install-test-'));
}

test('preflightTarget accepts a non-existent directory as fresh', () => {
    const base = tempDir();
    try {
        const target = path.join(base, 'new-install');
        const plan = installer.preflightTarget(target);
        assert.strictEqual(plan.ok, true);
        assert.strictEqual(plan.state, 'fresh');
        assert.strictEqual(plan.targetDir, path.resolve(target));
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('preflightTarget accepts an existing empty directory', () => {
    const base = tempDir();
    try {
        const plan = installer.preflightTarget(base);
        assert.strictEqual(plan.ok, true);
        assert.strictEqual(plan.state, 'empty');
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('preflightTarget refuses a non-empty directory and lists entries', () => {
    const base = tempDir();
    try {
        fs.writeFileSync(path.join(base, 'already.txt'), 'x');
        const plan = installer.preflightTarget(base);
        assert.strictEqual(plan.ok, false);
        assert.strictEqual(plan.code, 'TARGET_NOT_EMPTY');
        assert.deepStrictEqual(plan.entries, ['already.txt']);
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('cloneCandidates puts direct origin first unless a mirror is requested', () => {
    const direct = installer.cloneCandidates({});
    assert.strictEqual(direct[0], installer.COMFY_REPO);
    assert.ok(direct.length > 1);

    const mirrored = installer.cloneCandidates({
        useGithubMirror: true,
        githubMirrorUrl: 'https://mirror.example/'
    });
    assert.strictEqual(mirrored[0], `https://mirror.example/${installer.COMFY_REPO}`);
    assert.strictEqual(mirrored[mirrored.length - 1], installer.COMFY_REPO);

    const legacy = installer.cloneCandidates({ useGitHubProxy: true });
    assert.ok(legacy[0].startsWith('https://gh'));
    assert.strictEqual(legacy[legacy.length - 1], installer.COMFY_REPO);
});

test('pipIndexArgs adds --index-url only when the PyPI mirror is enabled', () => {
    assert.deepStrictEqual(installer.pipIndexArgs({}), []);
    assert.deepStrictEqual(installer.pipIndexArgs(null), []);
    assert.deepStrictEqual(
        installer.pipIndexArgs({ usePypiMirror: true, pypiMirrorUrl: 'https://mirror.example/simple' }),
        ['--index-url', 'https://mirror.example/simple']
    );
    assert.deepStrictEqual(installer.pipIndexArgs({ usePypiMirror: true }), [
        '--index-url',
        'https://pypi.tuna.tsinghua.edu.cn/simple'
    ]);
});

test('installComfyUI rejects up front when git is missing', async () => {
    const base = tempDir();
    try {
        await assert.rejects(
            () =>
                installer.installComfyUI({
                    targetDir: path.join(base, 'x'),
                    gitExe: '',
                    basePython: process.execPath
                }),
            (error) => error.code === 'MISSING_GIT'
        );
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('installComfyUI rejects up front when base Python is missing or absent on disk', async () => {
    const base = tempDir();
    try {
        await assert.rejects(
            () =>
                installer.installComfyUI({
                    targetDir: path.join(base, 'x'),
                    gitExe: process.execPath,
                    basePython: ''
                }),
            (error) => error.code === 'MISSING_PYTHON'
        );
        await assert.rejects(
            () =>
                installer.installComfyUI({
                    targetDir: path.join(base, 'x'),
                    gitExe: process.execPath,
                    basePython: path.join(base, 'no-such-python.exe')
                }),
            (error) => error.code === 'BAD_PYTHON'
        );
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('installComfyUI refuses a non-empty target before spawning git', async () => {
    const base = tempDir();
    try {
        fs.writeFileSync(path.join(base, 'busy.txt'), 'x');
        await assert.rejects(
            () =>
                installer.installComfyUI({
                    targetDir: base,
                    gitExe: process.execPath,
                    basePython: process.execPath
                }),
            (error) => error.code === 'TARGET_NOT_EMPTY'
        );
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('installComfyUI honours an already-cancelled token', async () => {
    const base = tempDir();
    try {
        const token = { cancelled: true, child: null };
        await assert.rejects(
            () =>
                installer.installComfyUI({
                    targetDir: path.join(base, 'x'),
                    gitExe: process.execPath,
                    basePython: process.execPath,
                    token
                }),
            (error) => error.code === 'CANCELLED'
        );
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

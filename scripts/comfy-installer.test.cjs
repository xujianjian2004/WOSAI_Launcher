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

test('preflightTarget refuses an existing file at the target path', () => {
    const base = tempDir();
    try {
        const file = path.join(base, 'not-a-dir');
        fs.writeFileSync(file, 'x');
        const plan = installer.preflightTarget(file);
        assert.strictEqual(plan.ok, false);
        assert.strictEqual(plan.code, 'TARGET_NOT_DIRECTORY');
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('a cancelled clone cleans up its staging tree so the target can be retried', async () => {
    const base = tempDir();
    const target = path.join(base, 'install');
    const fakeGit = path.join(base, 'git.exe');
    const fakePython = path.join(base, 'python.exe');
    fs.writeFileSync(fakeGit, '');
    fs.writeFileSync(fakePython, '');
    try {
        await assert.rejects(
            () =>
                installer.installComfyUI({
                    targetDir: target,
                    gitExe: fakeGit,
                    basePython: fakePython,
                    settings: {},
                    runCommand: async (_exe, args) => {
                        if (args[0] === 'clone') {
                            const staging = args[args.length - 1];
                            fs.mkdirSync(staging, { recursive: true });
                            fs.writeFileSync(path.join(staging, 'partial.bin'), 'x');
                            throw Object.assign(new Error('cancelled'), { code: 'CANCELLED' });
                        }
                        return '';
                    }
                }),
            (error) => error.code === 'CANCELLED'
        );
        assert.strictEqual(fs.existsSync(path.join(target, '.vlauncher-comfy-installing')), false);
        assert.strictEqual(
            installer.preflightTarget(target).ok,
            true,
            'leftover staging must not make the target non-empty'
        );
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

test('a failed venv step removes the cloned ComfyUI tree instead of leaving a half install', async () => {
    const base = tempDir();
    const target = path.join(base, 'install');
    const fakeGit = path.join(base, 'git.exe');
    const fakePython = path.join(base, 'python.exe');
    fs.writeFileSync(fakeGit, '');
    fs.writeFileSync(fakePython, '');
    try {
        await assert.rejects(
            () =>
                installer.installComfyUI({
                    targetDir: target,
                    gitExe: fakeGit,
                    basePython: fakePython,
                    settings: {},
                    runCommand: async (exe, args) => {
                        if (args[0] === 'clone') {
                            const staging = args[args.length - 1];
                            fs.mkdirSync(staging, { recursive: true });
                            fs.writeFileSync(path.join(staging, 'main.py'), '#');
                            return '';
                        }
                        if (exe === fakePython) throw new Error('venv boom');
                        return '';
                    }
                }),
            /venv boom/
        );
        assert.strictEqual(fs.existsSync(path.join(target, 'ComfyUI')), false);
        assert.strictEqual(
            installer.preflightTarget(target).ok,
            true,
            'the partially installed tree must be cleaned up'
        );
    } finally {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

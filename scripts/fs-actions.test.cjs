const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { resolveRequestedPath, openDirectory } = require('../electron/fs-actions.cjs');

const cacheDir = path.resolve(__dirname, '..', '.cache');
const tempDirs = [];

function setup() {
    fs.mkdirSync(cacheDir, { recursive: true });
    const tempDir = fs.mkdtempSync(path.join(cacheDir, 'fs-actions-'));
    tempDirs.push(tempDir);
    const root = path.join(tempDir, 'root');
    fs.mkdirSync(path.join(root, 'ComfyUI', 'input'), { recursive: true });
    fs.writeFileSync(path.join(root, 'ComfyUI', 'input', 'example.png'), 'x');
    const shared = path.join(tempDir, 'ComfyUI-Shared');
    fs.mkdirSync(path.join(shared, 'input'), { recursive: true });
    const file = path.join(tempDir, 'not-a-dir.txt');
    fs.writeFileSync(file, 'x');
    return { root, shared, sharedInput: path.join(shared, 'input'), file };
}

test.after(() => {
    for (const dir of tempDirs.splice(0)) {
        try {
            fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
        } catch (error) {
            console.warn(`[fs-actions.test] cleanup failed: ${dir}: ${error.message}`);
        }
    }
    try {
        fs.rmdirSync(cacheDir);
    } catch (_error) {
        /* shared cache dir */
    }
});

function fakeShell() {
    const calls = [];
    return {
        calls,
        openPath: async (target) => {
            calls.push(target);
            return '';
        }
    };
}

test('relative paths stay confined to the ComfyUI root', () => {
    const { root } = setup();
    const shell = fakeShell();
    const resolved = resolveRequestedPath(root, 'ComfyUI/input');
    assert.strictEqual(resolved, path.join(path.resolve(root), 'ComfyUI', 'input'));
    assert.strictEqual(resolveRequestedPath(root, '../escape'), null);
    assert.strictEqual(resolveRequestedPath(root, 'ComfyUI/../../escape'), null);
    assert.ok(shell.calls.length === 0);
});

test('openDirectory accepts only allowlisted absolute paths', async () => {
    const { root, sharedInput, shared, file } = setup();
    const shell = fakeShell();

    const allowed = await openDirectory({
        root,
        relativePath: sharedInput,
        allowedAbsolutePaths: [sharedInput],
        shell
    });
    assert.deepStrictEqual(allowed, { ok: true, targetPath: sharedInput });

    const rejected = await openDirectory({
        root,
        relativePath: path.join(shared, 'output'),
        allowedAbsolutePaths: [sharedInput],
        shell
    });
    assert.strictEqual(rejected.ok, false);
    assert.strictEqual(rejected.code, 'TRAVERSAL');
    assert.deepStrictEqual(shell.calls, [sharedInput]);

    const disjoint = await openDirectory({
        root,
        relativePath: file,
        allowedAbsolutePaths: [sharedInput],
        shell
    });
    assert.strictEqual(disjoint.code, 'TRAVERSAL');

    const notDirectory = await openDirectory({
        root,
        relativePath: file,
        allowedAbsolutePaths: [file],
        shell
    });
    assert.strictEqual(notDirectory.code, 'NOT_DIRECTORY');
});

test('openDirectory reports missing dirs and shell failures', async () => {
    const { root, sharedInput } = setup();
    const shell = fakeShell();
    const missing = await openDirectory({
        root,
        relativePath: path.join(path.dirname(sharedInput), 'missing'),
        allowedAbsolutePaths: [path.join(path.dirname(sharedInput), 'missing')],
        shell
    });
    assert.strictEqual(missing.code, 'MISSING');

    const failing = await openDirectory({
        root,
        relativePath: sharedInput,
        allowedAbsolutePaths: [sharedInput],
        shell: { openPath: async () => 'explorer failed' }
    });
    assert.strictEqual(failing.ok, false);
    assert.strictEqual(failing.code, 'OPEN_FAILED');
});

test('relative openDirectory still opens local dirs', async () => {
    const { root } = setup();
    const shell = fakeShell();
    const result = await openDirectory({ root, relativePath: 'ComfyUI/input', shell });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.targetPath, path.join(path.resolve(root), 'ComfyUI', 'input'));
    assert.deepStrictEqual(shell.calls, [result.targetPath]);
});

test('createModelSymlink replaces a dangling junction instead of failing with EEXIST', (t) => {
    if (process.platform !== 'win32') t.skip('junction test runs on Windows');
    const os = require('node:os');
    const { createModelSymlink } = require('../electron/fs-actions.cjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-symlink-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    const root = path.join(dir, 'pack');
    const comfyDir = path.join(root, 'ComfyUI');
    const targetPath = path.join(comfyDir, 'models');
    const sourcePath = path.join(dir, 'shared-models');
    const oldTarget = path.join(dir, 'deleted-target');
    fs.mkdirSync(comfyDir, { recursive: true });
    fs.mkdirSync(sourcePath, { recursive: true });
    fs.mkdirSync(oldTarget, { recursive: true });
    fs.symlinkSync(oldTarget, targetPath, 'junction');
    fs.rmdirSync(oldTarget); // target removed -> dangling junction
    assert.strictEqual(fs.existsSync(targetPath), false, 'existsSync follows the dead target');

    const res = createModelSymlink({ comfyRoot: root, sourcePath });
    assert.strictEqual(res.success, true, JSON.stringify(res));
    assert.strictEqual(fs.realpathSync(targetPath), fs.realpathSync(sourcePath));
});

test('createModelSymlink refuses real directories and catches unlink errors', (t) => {
    const os = require('node:os');
    const { createModelSymlink } = require('../electron/fs-actions.cjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-symlink-refuse-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    const root = path.join(dir, 'pack');
    const comfyDir = path.join(root, 'ComfyUI');
    const targetPath = path.join(comfyDir, 'models');
    const sourcePath = path.join(dir, 'src');
    fs.mkdirSync(targetPath, { recursive: true });
    fs.mkdirSync(sourcePath, { recursive: true });

    const refused = createModelSymlink({ comfyRoot: root, sourcePath });
    assert.strictEqual(refused.success, false);
    assert.strictEqual(refused.message, 'settings.messages.targetDirExists');
    assert.ok(fs.statSync(targetPath).isDirectory(), 'real directory untouched');

    // Existing symlink whose unlink fails must return {success:false}, never throw.
    const targetLink = path.join(dir, 'linked-root');
    fs.mkdirSync(comfyDir, { recursive: true });
    fs.rmSync(targetPath, { recursive: true, force: true });
    fs.symlinkSync(sourcePath, targetLink, 'junction');
    fs.unlinkSync(targetLink);
    fs.symlinkSync(sourcePath, targetPath, 'junction');
    const fsImpl = Object.create(fs, {
        unlinkSync: {
            value: () => {
                throw new Error('EPERM: operation not permitted, unlink');
            }
        }
    });
    const failed = createModelSymlink({ comfyRoot: root, sourcePath, fsImpl });
    assert.strictEqual(failed.success, false);
    assert.strictEqual(failed.message, 'settings.messages.symlinkCreateFailed');
    assert.strictEqual(failed.error, 'EPERM: operation not permitted, unlink');
});

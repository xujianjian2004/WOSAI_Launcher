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

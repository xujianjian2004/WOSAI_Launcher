'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const backup = require('../electron/backup-service.cjs');

function fixture(t) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'vlauncher-bak-'));
    t.after(() => {
        try {
            fs.rmSync(base, { recursive: true, force: true });
        } catch (_e) {
            /* ignore */
        }
    });
    return base;
}

test('the environment root is the venv, not its Scripts folder', (t) => {
    const base = fixture(t);
    const venv = path.join(base, '.venv');
    fs.mkdirSync(path.join(venv, 'Scripts'), { recursive: true });
    fs.mkdirSync(path.join(venv, 'Lib', 'site-packages'), { recursive: true });
    fs.writeFileSync(path.join(venv, 'Scripts', 'python.exe'), '');
    fs.writeFileSync(path.join(venv, 'pyvenv.cfg'), 'home = C:/Python313\n');

    assert.equal(backup.resolveEnvRoot(path.join(venv, 'Scripts', 'python.exe')), venv);

    // A plain interpreter folder stays as it is.
    const portable = path.join(base, 'python_embeded');
    fs.mkdirSync(portable);
    fs.writeFileSync(path.join(portable, 'python.exe'), '');
    assert.equal(backup.resolveEnvRoot(path.join(portable, 'python.exe')), portable);
});

test('an environment root is recognised by its markers', (t) => {
    const base = fixture(t);
    const venv = path.join(base, 'env');
    fs.mkdirSync(path.join(venv, 'Lib', 'site-packages'), { recursive: true });
    assert.equal(backup.isEnvRoot(venv), true);
    assert.equal(backup.isEnvRoot(path.join(base, 'nope')), false);

    const portable = path.join(base, 'py');
    fs.mkdirSync(portable);
    fs.writeFileSync(path.join(portable, 'python.exe'), '');
    assert.equal(backup.isEnvRoot(portable), true);
});

test('empty and missing targets both count as empty', async (t) => {
    const base = fixture(t);
    assert.equal(await backup.isEmptyDir(path.join(base, 'missing')), true);
    fs.mkdirSync(path.join(base, 'empty'));
    assert.equal(await backup.isEmptyDir(path.join(base, 'empty')), true);
    fs.writeFileSync(path.join(base, 'empty', 'x.txt'), '1');
    assert.equal(await backup.isEmptyDir(path.join(base, 'empty')), false);
});

test('directory stats count files and bytes', async (t) => {
    const base = fixture(t);
    const root = path.join(base, 'tree');
    fs.mkdirSync(path.join(root, 'a', 'b'), { recursive: true });
    fs.writeFileSync(path.join(root, 'one.txt'), 'x'.repeat(10));
    fs.writeFileSync(path.join(root, 'a', 'two.txt'), 'x'.repeat(20));
    fs.writeFileSync(path.join(root, 'a', 'b', 'three.txt'), 'x'.repeat(30));

    const stats = await backup.dirStats(root);
    assert.equal(stats.files, 3);
    assert.equal(stats.bytes, 60);
});

test('robocopy lines are turned into progress, errors stay visible', () => {
    assert.deepEqual(backup.parseRobocopyLine('\t  \u65b0\u6587\u4ef6\t\t   12345\tC:\\x\\y.txt'), {
        bytes: 12345,
        file: 'C:\\x\\y.txt'
    });
    assert.deepEqual(backup.parseRobocopyLine(''), null);
    assert.deepEqual(backup.parseRobocopyLine('   Total    Copied   Skipped'), null);

    const error = backup.parseRobocopyLine('ERROR 32 (0x00000020) Copying File C:\\x\\busy.dll');
    assert.equal(typeof error.error, 'string');
});

test(
    'a small tree survives a real robocopy round trip',
    { skip: process.platform !== 'win32' },
    async (t) => {
        const base = fixture(t);
        const source = path.join(base, 'env');
        const target = path.join(base, 'copy');
        fs.mkdirSync(path.join(source, 'Lib'), { recursive: true });
        for (let i = 0; i < 5; i += 1)
            fs.writeFileSync(path.join(source, 'Lib', `m${i}.py`), 'x'.repeat(100));

        let copiedEvents = 0;
        const result = await backup.runRobocopy({
            source,
            target,
            onFile: () => {
                copiedEvents += 1;
            }
        });

        assert.ok(result.code >= 0 && result.code <= 7, `robocopy exit code ${result.code}`);
        assert.equal(result.copied, 5);
        assert.equal(copiedEvents, 5);
        assert.equal(fs.readdirSync(path.join(target, 'Lib')).length, 5);
    }
);

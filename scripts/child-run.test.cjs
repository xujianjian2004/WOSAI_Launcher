const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const helpers = require('../electron/child-run.cjs');

function tempDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-child-run-'));
}

test('run captures stdout from a successful child process', async () => {
    const lines = [];
    const out = await helpers.run(process.execPath, ['-e', 'console.log("hello"); console.log("world")'], {
        onLog: (line) => lines.push(line)
    });
    assert.match(out, /hello/);
    assert.match(out, /world/);
    assert.deepStrictEqual(lines.filter(Boolean), ['hello', 'world']);
});

test('run rejects with PROCESS_FAILED_<code> and includes child output', async () => {
    await assert.rejects(
        () =>
            helpers.run(process.execPath, ['-e', 'console.error("boom"); process.exit(3)'], {
                timeoutMs: 5000
            }),
        (error) => {
            assert.strictEqual(error.code, 'PROCESS_FAILED_3');
            assert.match(error.message, /boom/);
            return true;
        }
    );
});

test('run summarizes huge git-style failure output instead of dumping every path', async () => {
    const script = [
        "console.error('error: The following untracked working tree files would be overwritten by merge:');",
        "for (let i = 0; i < 3000; i += 1) console.error('\\tweb/thumb_' + i + '.jpg');",
        'process.exit(1);'
    ].join('');
    await assert.rejects(
        () => helpers.run(process.execPath, ['-e', script], { timeoutMs: 10000 }),
        (error) => {
            assert.strictEqual(error.code, 'PROCESS_FAILED_1');
            assert.match(error.message, /would be overwritten by merge/);
            assert.match(error.message, /web\/thumb_0\.jpg/);
            assert.match(error.message, /more lines/);
            assert.ok(error.message.length < 1000, `message stayed long: ${error.message.length}`);
            return true;
        }
    );
});

test('run rejects a missing executable without throwing synchronously', async () => {
    await assert.rejects(
        () => helpers.run('', ['--version']),
        (error) => error.code === 'MISSING_EXECUTABLE'
    );
});

test('run times out a hanging child with PROCESS_TIMEOUT', async () => {
    await assert.rejects(
        () => helpers.run(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { timeoutMs: 120 }),
        (error) => {
            assert.strictEqual(error.code, 'PROCESS_TIMEOUT');
            assert.match(error.message, /Timed out after 120ms/);
            return true;
        }
    );
});

test('readRemoteUrl parses origin url from .git/config', () => {
    const dir = tempDir();
    try {
        fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
        fs.writeFileSync(
            path.join(dir, '.git', 'config'),
            [
                '[core]',
                '\trepositoryformatversion = 0',
                '[remote "origin"]',
                '\turl = https://github.com/example/repo.git',
                '\tfetch = +refs/heads/*:refs/remotes/origin/*',
                '[branch "main"]',
                '\tremote = origin'
            ].join('\n'),
            'utf8'
        );
        assert.strictEqual(helpers.readRemoteUrl(dir), 'https://github.com/example/repo.git');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('readRemoteUrl returns empty string when .git/config is absent', () => {
    const dir = tempDir();
    try {
        assert.strictEqual(helpers.readRemoteUrl(dir), '');
        assert.strictEqual(helpers.readRemoteUrl(path.join(dir, 'missing')), '');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('formatDate pads components and passes through unparseable input', () => {
    assert.strictEqual(helpers.formatDate(''), '');
    assert.strictEqual(helpers.formatDate('not-a-date'), 'not-a-date');
    const formatted = helpers.formatDate('2026-01-02T03:04:05');
    assert.match(formatted, /^2026-01-0[12] \d{2}:\d{2}:\d{2}$/);
});

test('mapLimit preserves order and never exceeds the concurrency limit', async () => {
    let active = 0;
    let peak = 0;
    const items = [1, 2, 3, 4, 5, 6, 7];
    const results = await helpers.mapLimit(items, 3, async (item) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 10));
        active -= 1;
        return item * 2;
    });
    assert.deepStrictEqual(results, [2, 4, 6, 8, 10, 12, 14]);
    assert.ok(peak <= 3, `peak concurrency ${peak} exceeded limit`);
});

test('fail throws an error carrying the given code', () => {
    assert.throws(
        () => helpers.fail('MY_CODE', 'something broke'),
        (error) => {
            assert.strictEqual(error.code, 'MY_CODE');
            assert.strictEqual(error.message, 'something broke');
            return true;
        }
    );
});

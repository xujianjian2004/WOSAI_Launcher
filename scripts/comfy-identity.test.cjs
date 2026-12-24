'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const identity = require('../electron/comfy-identity.cjs');
const gitSafe = require('../electron/git-safe-dir.cjs');

// ── identity gate on command lines ───────────────────────────────────────────

test('isComfyCommandline accepts both launch shapes for the pack', () => {
    // Launcher spawn: python -s <root>/ComfyUI/main.py ...
    assert.ok(
        identity.isComfyCommandline(
            '"H:\\ComfyUI\\python\\python.exe" -s "H:\\ComfyUI\\ComfyUI\\main.py" --windows-standalone-build --port 8188',
            'H:\\ComfyUI'
        )
    );
    // Manual pack bat style: cd into ComfyUI, relative main.py, absolute exe.
    assert.ok(
        identity.isComfyCommandline(
            'H:\\ComfyUI\\python\\python.exe -u main.py --port 8188 --cuda-malloc',
            'H:/ComfyUI/'
        )
    );
    // Trailing-backslash and mixed separators normalize the same.
    assert.ok(
        identity.isComfyCommandline(
            'C:\\packs\\ComfyUI 包\\python\\python.exe "C:/packs/ComfyUI 包/ComfyUI/main.py"',
            'C:\\packs\\ComfyUI 包\\'
        )
    );
});

test('isComfyCommandline rejects lookalikes (browser, other pack, launcher)', () => {
    // No main.py at all: whatever else listens on 8188.
    assert.ok(
        !identity.isComfyCommandline('"C:\\Program Files\\Some App\\app.exe" --port 8188', 'H:\\ComfyUI')
    );
    // Same main.py token but a DIFFERENT pack directory.
    assert.ok(
        !identity.isComfyCommandline(
            '"D:\\Other\\python\\python.exe" -s "D:\\Other\\ComfyUI\\main.py"',
            'H:\\ComfyUI'
        )
    );
    // The launcher exe itself lives inside the pack but never runs main.py.
    assert.ok(!identity.isComfyCommandline('"H:\\ComfyUI\\WOSAI_Launcher.exe" --some-flag', 'H:\\ComfyUI'));
    assert.ok(!identity.isComfyCommandline('', 'H:\\ComfyUI'));
});

test('firstToken / python name matching', () => {
    assert.strictEqual(
        identity.firstToken('"C:\\Program Files\\x\\python.exe" main.py'),
        'C:\\Program Files\\x\\python.exe'
    );
    assert.strictEqual(
        identity.firstToken('H:\\ComfyUI\\python\\python.exe -u main.py'),
        'H:\\ComfyUI\\python\\python.exe'
    );
    assert.ok(identity.isPythonName('python.exe'));
    assert.ok(identity.isPythonName('pythonw.exe'));
    assert.ok(identity.isPythonName('python313.exe'));
    assert.ok(!identity.isPythonName('pwsh.exe'));
    assert.ok(!identity.isPythonName('python-service.dll'));
});

test('parseProcessRows filters CIM output to identity-passing python rows', () => {
    const rows = [
        '1234\tpython.exe\tH:\\ComfyUI\\python\\python.exe -s "H:\\ComfyUI\\ComfyUI\\main.py" --port 8188',
        '5678\tpowershell.exe\tH:\\ComfyUI\\python\\python.exe main.py',
        '99\tmsedge.exe\tmsedge.exe http://127.0.0.1:8188',
        '2000\tpython.exe\t"D:\\Other\\python.exe" "D:\\Other\\ComfyUI\\main.py"',
        '7\tpython.exe\t\t',
        'garbage line',
        '3000\tpython.exe\tH:\\ComfyUI\\python\\python.exe -s H:\\ComfyUI\\ComfyUI\\main.py --port 8189'
    ].join('\n');
    const kept = identity.parseProcessRows(rows, { comfyDir: 'H:\\ComfyUI', excludePids: [7, 3000] });
    assert.deepStrictEqual(
        kept.map((r) => r.pid),
        [1234]
    );
});

// ── pidfile shapes ────────────────────────────────────────────────────────────

test('pidfile round-trips and rejects garbage', () => {
    const built = identity.buildPidfile({ pid: 4242, port: 8190, envId: 'e1', logPath: 'X:\\l.log' });
    const parsed = identity.parsePidfile(JSON.stringify(built));
    assert.deepStrictEqual(
        { pid: parsed.pid, port: parsed.port, envId: parsed.envId, logPath: parsed.logPath },
        { pid: 4242, port: 8190, envId: 'e1', logPath: 'X:\\l.log' }
    );
    assert.strictEqual(identity.parsePidfile('not json'), null);
    assert.strictEqual(identity.parsePidfile('{"pid": 0, "port": 8188}'), null);
    assert.strictEqual(identity.parsePidfile('{"pid": 5, "port": 99999}'), null);
    assert.strictEqual(identity.parsePidfile('{"pid": "abc", "port": 8188}'), null);
});

test('clearPidfile only removes the record for the expected PID', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-pidfile-'));
    const file = path.join(dir, 'comfyui.pid');
    try {
        identity.writePidfile(file, { pid: 111, port: 8188 });
        assert.strictEqual(identity.clearPidfile(file, 222), false); // rival session
        assert.ok(fs.existsSync(file));
        assert.strictEqual(identity.clearPidfile(file, 111), true);
        assert.ok(!fs.existsSync(file));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// ── adoption decision table ──────────────────────────────────────────────────

test('decideAdoption prefers a verified pidfile and refuses ambiguous owners', () => {
    const good = 'H:\\ComfyUI\\python\\python.exe -s H:\\ComfyUI\\ComfyUI\\main.py';
    const pidfile = { pid: 100, port: 8190, logPath: 'x' };
    // Alive + identity + we own the port: adopt via pidfile.
    assert.deepStrictEqual(
        identity.decideAdoption({
            pidfile,
            pidfileAlive: true,
            pidfileCommandline: good,
            comfyDir: 'H:\\ComfyUI',
            portOwnerPids: [100]
        }),
        { pid: 100, port: 8190, via: 'pidfile', logPath: 'x' }
    );
    // Alive + identity + nobody listening yet (still booting): adopt.
    assert.strictEqual(
        identity.decideAdoption({
            pidfile,
            pidfileAlive: true,
            pidfileCommandline: good,
            comfyDir: 'H:\\ComfyUI',
            portOwnerPids: []
        }).via,
        'pidfile'
    );
    // Alive + identity but a FOREIGN pid owns the port: refuse.
    assert.strictEqual(
        identity.decideAdoption({
            pidfile,
            pidfileAlive: true,
            pidfileCommandline: good,
            comfyDir: 'H:\\ComfyUI',
            portOwnerPids: [777]
        }),
        null
    );
    // Dead pidfile, but the port scan found a verified candidate: adopt it.
    assert.deepStrictEqual(
        identity.decideAdoption({
            pidfile: { pid: 100, port: 8190 },
            pidfileAlive: false,
            pidfileCommandline: '',
            comfyDir: 'H:\\ComfyUI',
            candidates: [{ pid: 200, port: 8188 }],
            portOwnerPids: [200]
        }).via,
        'port-scan'
    );
});

test('uv-venv redirector: pidfile stub alive, child owns the port → adopt the child', () => {
    const stub =
        'D:\\Comfy-Desktop\\ComfyUI-Installs\\ComfyUI\\ComfyUI\\.venv\\Scripts\\python.exe -s main.py';
    const decision = identity.decideAdoption({
        pidfile: { pid: 37640, port: 8188, logPath: 'x' },
        pidfileAlive: true,
        pidfileCommandline: stub,
        comfyDir: 'D:\\Comfy-Desktop\\ComfyUI-Installs\\ComfyUI',
        portOwnerPids: [42192],
        candidates: [{ pid: 42192, port: 8188 }]
    });
    assert.ok(decision);
    assert.strictEqual(decision.pid, 42192);
    assert.strictEqual(decision.stubPid, 37640);
    assert.strictEqual(decision.port, 8188);
    // A foreign owner with no identity-verified candidate still refuses.
    assert.strictEqual(
        identity.decideAdoption({
            pidfile: { pid: 37640, port: 8188 },
            pidfileAlive: true,
            pidfileCommandline: stub,
            comfyDir: 'D:\\Comfy-Desktop\\ComfyUI-Installs\\ComfyUI',
            portOwnerPids: [999],
            candidates: [{ pid: 42192, port: 8188 }]
        }),
        null
    );
});

// ── git safe.directory scoping ───────────────────────────────────────────────

test('safeDirPatterns covers both slash forms and the children wildcard', () => {
    const p = gitSafe.safeDirPatterns('H:\\ComfyUI');
    // Exact expectations (keeps author case, adds both spellings):
    assert.ok(p.includes('H:/ComfyUI'));
    assert.ok(p.includes('H:/ComfyUI/*'));
    assert.ok(p.includes('H:\\ComfyUI'));
    assert.ok(p.includes('H:\\ComfyUI\\*'));
    assert.strictEqual(gitSafe.safeDirPatterns('').length, 0);
});

test('applySafeDirEnv re-scopes cleanly on environment switch (no stale index)', () => {
    const env = {};
    gitSafe.applySafeDirEnv(env, 'H:\\ComfyUI');
    assert.strictEqual(env.GIT_CONFIG_COUNT, '4');
    // Switch to a shorter pattern set is impossible today (always 4), but a
    // switch to ANOTHER root must never leave the old value at any index:
    gitSafe.applySafeDirEnv(env, 'D:\\pack\\ComfyUI-Installs');
    assert.strictEqual(env.GIT_CONFIG_COUNT, '4');
    const values = [0, 1, 2, 3, 4, 5].map((i) => env[`GIT_CONFIG_VALUE_${i}`]).filter(Boolean);
    assert.ok(
        values.every((v) => v.startsWith('D:')),
        `stale value survived: ${values}`
    );
    // Blank root must strip the whole block.
    gitSafe.applySafeDirEnv(env, '');
    assert.strictEqual(env.GIT_CONFIG_COUNT, undefined);
    assert.strictEqual(env.GIT_CONFIG_KEY_0, undefined);
});

test('safeDirBatchLines emits quoted cmd set lines', () => {
    const lines = gitSafe.safeDirBatchLines('H:\\ComfyUI');
    assert.ok(lines.length === 9 && lines[0].startsWith('set "GIT_CONFIG_COUNT=4"'));
    assert.ok(lines.every((l) => /^set "GIT_CONFIG_(COUNT|KEY_\d|VALUE_\d)=.*"$/.test(l)));
});

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const port = require('../electron/port-service.cjs');

test('resolvePort reads --port from custom args, defaulting to 8188', () => {
    assert.strictEqual(port.resolvePort(''), 8188);
    assert.strictEqual(port.resolvePort('--port 9000'), 9000);
    assert.strictEqual(port.resolvePort('--port=9555 --cpu'), 9555);
    assert.strictEqual(port.resolvePort('--listen 0.0.0.0 --port 1234'), 1234);
    // Out-of-range ports make ComfyUI's own bind fail; fall back to the default.
    assert.strictEqual(port.resolvePort('--port 99999'), 8188);
    assert.strictEqual(port.resolvePort('--port 80'), 8188);
    assert.strictEqual(port.resolvePort('--port 65536'), 8188);
});

test('applyPort strips every existing --port form and pins the final one', () => {
    assert.deepStrictEqual(port.applyPort(['-s', 'main.py', '--port', '8188', '--cpu'], 8190), [
        '-s',
        'main.py',
        '--cpu',
        '--port',
        '8190'
    ]);
    assert.deepStrictEqual(port.applyPort(['-s', 'main.py', '--port=8188'], 8188), [
        '-s',
        'main.py',
        '--port',
        '8188'
    ]);
    assert.deepStrictEqual(port.applyPort('-s main.py', 8191), ['-s', 'main.py', '--port', '8191']);
});

test('parseNetstatPids keeps only LISTENING rows for the exact port', () => {
    const sample = [
        '  TCP    127.0.0.1:8188         0.0.0.0:0              LISTENING       1234',
        '  TCP    0.0.0.0:8188           0.0.0.0:0              LISTENING       1234',
        '  TCP    127.0.0.1:81888        0.0.0.0:0              LISTENING       9999',
        '  TCP    127.0.0.1:8189         0.0.0.0:0              LISTENING       777',
        '  TCP    127.0.0.1:8188         127.0.0.1:52000        ESTABLISHED     555',
        '  TCP    [::1]:8188             [::]:0                 LISTENING       4321'
    ].join('\r\n');
    assert.deepStrictEqual(
        port.parseNetstatPids(sample, 8188).sort((a, b) => a - b),
        [1234, 4321]
    );
    assert.deepStrictEqual(port.parseNetstatPids(sample, 8189), [777]);
    assert.deepStrictEqual(port.parseNetstatPids('', 8188), []);
});

test('parseTasklistCsv maps PID to image name from quoted CSV rows', () => {
    const sample = [
        '"python.exe","1234","Console","1","1,234 K"',
        '"ComfyUI Helper.exe","4321","Console","1","5,678 K"'
    ].join('\r\n');
    assert.deepStrictEqual(port.parseTasklistCsv(sample), { 1234: 'python.exe', 4321: 'ComfyUI Helper.exe' });
});

test('killOwner refuses junk and itself without touching the OS', async () => {
    assert.strictEqual((await port.killOwner('abc')).ok, false);
    assert.strictEqual((await port.killOwner(0)).ok, false);
    assert.strictEqual((await port.killOwner(-9)).ok, false);
    assert.strictEqual((await port.killOwner(process.pid)).ok, false);
});

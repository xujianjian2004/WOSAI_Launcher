'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLogSink } = require('../electron/log-sink.cjs');

function tmpdir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-sink-'));
}

test('attach captures console lines into the ring tail', () => {
    const dir = tmpdir();
    const sink = createLogSink();
    const orig = console.log;
    sink.attach(dir, { mirror: false });
    try {
        console.log('[Scope] hello', { a: 1 });
        console.error('[Scope] boom');
        const tail = sink.tail();
        assert.match(tail, /INFO\s+\[Scope\] hello \{ a: 1 \}/);
        assert.match(tail, /ERROR\s+\[Scope\] boom/);
    } finally {
        console.log = orig;
        sink.detach();
    }
});

test('flush writes pending lines to launcher.log; detach restores console', () => {
    const dir = tmpdir();
    const sink = createLogSink();
    const before = console.warn;
    sink.attach(dir, { mirror: false });
    console.warn('careful');
    sink.flush();
    assert.equal(typeof console.warn, 'function');
    sink.detach();
    assert.equal(console.warn, before, 'original console.warn restored');
    const content = fs.readFileSync(path.join(dir, 'launcher.log'), 'utf8');
    assert.match(content, /WARN\s+careful/);
});

test('oversized log rotates to launcher.log.1', () => {
    const dir = tmpdir();
    const file = path.join(dir, 'launcher.log');
    fs.writeFileSync(file, 'x'.repeat(600 * 1024));
    const sink = createLogSink();
    sink.attach(dir, { mirror: false });
    console.log('after rotate');
    sink.flush();
    sink.detach();
    assert.ok(fs.existsSync(file + '.1'), 'previous generation kept');
    assert.match(fs.readFileSync(file, 'utf8'), /after rotate/);
});

test('ring keeps only the most recent lines', () => {
    const dir = tmpdir();
    const sink = createLogSink();
    sink.attach(dir, { mirror: false });
    for (let i = 0; i < 700; i++) console.log('line ' + i);
    const lines = sink.tail(1000).split('\n');
    sink.detach();
    assert.ok(lines.length <= 600, 'ring capped, got ' + lines.length);
    assert.match(lines[lines.length - 1], /line 699/);
    assert.doesNotMatch(lines[0], /line 0 /);
});

test('broken log dir never throws outward', () => {
    const sink = createLogSink();
    sink.attach(path.join(os.tmpdir(), 'definitely-missing-' + Date.now(), 'nested'), { mirror: false });
    assert.doesNotThrow(() => {
        console.log('survives');
        sink.flush();
    });
    sink.detach();
});

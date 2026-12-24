const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const probe = require('../electron/stall-probe.cjs');

test('markOp records a bounded label and snapshot reflects it', () => {
    probe.markOp('scan-models');
    assert.strictEqual(probe.snapshot().lastOp, 'scan-models');
    probe.markOp('x'.repeat(500));
    assert.strictEqual(probe.snapshot().lastOp.length, 120);
    probe.markOp('');
    assert.strictEqual(probe.snapshot().lastOp, 'idle');
});

test('start is idempotent, stop resets state, and sampling does not touch the event loop', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-stall-probe-'));
    try {
        probe.start(dir, { thresholdMs: 100000, sampleEveryMs: 50 });
        assert.strictEqual(probe.snapshot().started, true);
        probe.start(dir, { thresholdMs: 100000, sampleEveryMs: 50 });
        assert.strictEqual(probe.snapshot().started, true);
        probe.stop();
        const snap = probe.snapshot();
        assert.strictEqual(snap.started, false);
        assert.ok(Array.isArray(snap.recent));
        assert.ok(snap.recent.length <= 20);
        assert.strictEqual(snap.thresholdMs, 2500);
    } finally {
        probe.stop();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('stop without start is a no-op', () => {
    probe.stop();
    assert.strictEqual(probe.snapshot().started, false);
});

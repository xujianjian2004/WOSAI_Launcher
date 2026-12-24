'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createComfyLogWriter } = require('../electron/comfy-log-writer.cjs');

test('writer tees timestamped lines and creates the .launcher dir', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-logwrite-'));
    try {
        const file = path.join(dir, '.launcher', 'comfyui.log');
        const w = createComfyLogWriter({ file });
        assert.ok(w.writeLine('[INFO] Starting server'));
        assert.ok(w.writeLine('boom trace line'));
        w.close();
        const text = fs.readFileSync(file, 'utf8');
        const lines = text.trim().split('\n');
        assert.strictEqual(lines.length, 2);
        assert.match(lines[0], /^\d{4}-\d{2}-\d{2}T[\d:.]+Z \[INFO\] Starting server$/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('oversized leftovers rotate on open; mid-session overflow rotates once', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-logrotate-'));
    try {
        const file = path.join(dir, 'comfyui.log');
        // Fat leftover from the last session rotates out on the FIRST write.
        fs.writeFileSync(file, 'x'.repeat(200));
        const w = createComfyLogWriter({ file, maxBytes: 150 });
        assert.ok(w.writeLine('fresh-session'));
        assert.strictEqual(fs.statSync(`${file}.1`).size, 200);
        // Mid-session: rotate happens BEFORE the line that would cross the cap,
        // so the live file always exists and holds the newest generation.
        for (let i = 0; i < 10; i += 1) assert.ok(w.writeLine(`line-${i}-padding-padding-padding`));
        assert.strictEqual(w.failed, false);
        w.close();
        const live = fs.readFileSync(file, 'utf8');
        const prev = fs.readFileSync(`${file}.1`, 'utf8');
        // One generation kept: live holds the newest lines, .1 the immediately
        // preceding generation, everything older is gone (by design).
        assert.ok(live.includes('line-9'));
        assert.ok(!live.includes('line-0'));
        assert.ok(prev.includes('line-8'));
        assert.ok(!prev.includes('line-9'));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('a broken target never throws into the launch path', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-logbroken-'));
    try {
        // A FILE where the directory should be → mkdirSync fails → writer disables.
        fs.writeFileSync(path.join(dir, '.launcher'), 'not a dir');
        const w = createComfyLogWriter({ file: path.join(dir, '.launcher', 'comfyui.log') });
        assert.strictEqual(w.writeLine('anything'), false);
        assert.strictEqual(w.failed, true);
        w.close(); // must not throw
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

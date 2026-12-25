'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const rg = require('../electron/render-guard.cjs');

test('nextMode escalates one step and caps at safe', () => {
    assert.equal(rg.nextMode('auto'), 'compat');
    assert.equal(rg.nextMode('compat'), 'safe');
    assert.equal(rg.nextMode('safe'), 'safe');
    assert.equal(rg.nextMode('garbage'), 'compat'); // normalizes to auto first
});

test('flags map modes onto Electron GPU switches', () => {
    assert.equal(rg.flagsForMode('auto').disableHardwareAcceleration, false);
    assert.deepEqual(rg.flagsForMode('auto').commandLine, []);
    assert.ok(rg.flagsForMode('compat').commandLine.includes('disable-gpu-compositing'));
    assert.equal(rg.flagsForMode('compat').disableHardwareAcceleration, false);
    assert.equal(rg.flagsForMode('safe').disableHardwareAcceleration, true);
    assert.equal(rg.flagsForMode('safe').safeUi, true);
    assert.ok(rg.flagsForMode('safe').commandLine.includes('disable-gpu'));
});

test('a graphics crash escalates the stored mode', () => {
    const decision = rg.decideBootMode({ mode: 'auto', lastReason: rg.REASON.graphicsCrash, cleanCount: 0 });
    assert.equal(decision.mode, 'compat');
    assert.equal(decision.escalated, true);
});

test('a force-kill / unknown exit does NOT escalate', () => {
    const decision = rg.decideBootMode({ mode: 'compat', lastReason: rg.REASON.user, cleanCount: 2 });
    assert.equal(decision.mode, 'compat');
    assert.equal(decision.escalated, false);
});

test('clean exits auto-promote a degraded mode back to auto past the threshold', () => {
    const before = rg.decideBootMode({
        mode: 'compat',
        lastReason: rg.REASON.clean,
        cleanCount: rg.AUTO_PROMOTE_THRESHOLD - 1
    });
    assert.equal(before.mode, 'compat');
    assert.equal(before.promoted, false);
    const after = rg.decideBootMode({
        mode: 'compat',
        lastReason: rg.REASON.clean,
        cleanCount: rg.AUTO_PROMOTE_THRESHOLD
    });
    assert.equal(after.mode, 'auto');
    assert.equal(after.promoted, true);
});

test('auto mode is a no-op for promotion', () => {
    const decision = rg.decideBootMode({ mode: 'auto', lastReason: rg.REASON.clean, cleanCount: 99 });
    assert.equal(decision.mode, 'auto');
    assert.equal(decision.promoted, false);
});

test('decideBootMode survives a missing/corrupt prior state', () => {
    assert.equal(rg.decideBootMode(undefined).mode, 'auto');
    assert.equal(rg.decideBootMode({}).mode, 'auto');
    assert.equal(rg.decideBootMode({ mode: 123 }).mode, 'auto');
});

test('a manual mode reset clears the crash phase so the next boot honours it', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-render-guard-'));
    try {
        rg.prepare(dir, null, { version: '1.0.0' });
        rg.recordGraphicsCrash(dir, 'gpu process gone');
        assert.equal(rg.readState(dir).phase, 'crashed');
        rg.setMode(dir, 'auto');
        rg.finish(dir);
        const state = rg.readState(dir);
        assert.equal(state.lastReason, rg.REASON.clean);
        assert.equal(rg.decideBootMode(state).mode, 'auto');
        assert.equal(rg.decideBootMode(state).escalated, false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

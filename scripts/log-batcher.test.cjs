'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLogBatcher } = require('../electron/log-batcher.cjs');

function fakeTimers() {
    const scheduled = [];
    return {
        setTimeout: (fn, ms) => {
            scheduled.push({ fn, ms });
            return scheduled.length;
        },
        clearTimeout: (id) => {
            if (id) scheduled[id - 1] = null;
        },
        fireAll: () => {
            for (const t of scheduled.splice(0).filter(Boolean)) t.fn();
        },
        count: () => scheduled.filter(Boolean).length
    };
}

test('push buffers; the timer flush sends one batch for a burst', () => {
    const timers = fakeTimers();
    const sent = [];
    const b = createLogBatcher((batch) => sent.push(batch), {
        flushMs: 60,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout
    });
    for (let i = 0; i < 50; i++) b.push({ message: 'line ' + i, type: 'info', ts: i });
    assert.equal(sent.length, 0, 'nothing sent before the window closes');
    assert.equal(b.pending, 50);
    timers.fireAll();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].length, 50);
    assert.equal(b.pending, 0);
});

test('size threshold flushes immediately without waiting', () => {
    const timers = fakeTimers();
    const sent = [];
    const b = createLogBatcher((batch) => sent.push(batch), {
        flushSize: 5,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout
    });
    for (let i = 0; i < 12; i++) b.push({ message: 'l' + i });
    assert.equal(sent.length, 2, 'two full batches went out');
    assert.equal(b.pending, 2, 'remainder stays queued');
    timers.fireAll();
    assert.equal(sent.length, 3);
    assert.equal(sent[2].length, 2);
});

test('explicit flush delivers and is idempotent', () => {
    const timers = fakeTimers();
    const sent = [];
    const b = createLogBatcher((batch) => sent.push(batch), {
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout
    });
    b.push({ message: 'last words' });
    assert.equal(b.flush(), 1);
    assert.equal(sent[0][0].message, 'last words');
    assert.equal(b.flush(), 0, 'second flush sends nothing');
    assert.equal(sent.length, 1);
});

test('flush cancels the pending timer so no empty re-send happens', () => {
    const timers = fakeTimers();
    const sent = [];
    const b = createLogBatcher((batch) => sent.push(batch), {
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout
    });
    b.push({ message: 'x' });
    b.flush();
    assert.equal(timers.count(), 0, 'timer was cancelled');
    timers.fireAll();
    assert.equal(sent.length, 1);
});

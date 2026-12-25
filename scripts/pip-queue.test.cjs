'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const pipQueue = require('../electron/pip-queue.cjs');

test('acquire hands the turn to holders in FIFO order and frees the queue on release', async () => {
    assert.equal(pipQueue.isBusy(), false);
    const order = [];
    const release1 = await pipQueue.acquire('a');
    order.push('a-start');
    assert.equal(pipQueue.isBusy(), true);

    const second = pipQueue.acquire('b').then((release) => {
        order.push('b-start');
        release();
    });
    const third = pipQueue.acquire('c').then((release) => {
        order.push('c-start');
        release();
    });

    // Still held: later acquires queue, never overtake.
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(order, ['a-start']);
    assert.equal(pipQueue.isBusy(), true);

    release1();
    await Promise.all([second, third]);
    assert.deepEqual(order, ['a-start', 'b-start', 'c-start']);
    assert.equal(pipQueue.isBusy(), false);
});

test('isBusy stays true while a waiter is queued, not only while running', async () => {
    const release1 = await pipQueue.acquire('core-sync');
    const waiting = pipQueue.acquire('extension-task');
    assert.equal(pipQueue.isBusy(), true);
    release1();
    const release2 = await waiting;
    assert.equal(pipQueue.isBusy(), true);
    release2();
    assert.equal(pipQueue.isBusy(), false);
});

test('a rejected holder still frees the queue when it releases in finally', async () => {
    const release = await pipQueue.acquire('extension-task');
    try {
        throw new Error('pip failed');
    } catch (_error) {
        /* the caller maps this to FAILED; the finally below must run regardless */
    } finally {
        release();
    }
    assert.equal(pipQueue.isBusy(), false);
    const next = await pipQueue.acquire('core-sync');
    assert.equal(pipQueue.isBusy(), true);
    next();
});

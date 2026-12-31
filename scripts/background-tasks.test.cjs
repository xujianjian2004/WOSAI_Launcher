const test = require('node:test');
const assert = require('node:assert/strict');
const { reduce, activeCount, emptyState } = require('../services/backgroundTasks.ts');

const INSTALL = 'install';

test('install progress becomes a running task then a done task', () => {
    let s = reduce(emptyState, { source: 'install', event: { phase: 'clone', percent: 30 } }, 1000);
    assert.equal(activeCount(s), 1);
    assert.equal(s.tasks.find((t) => t.id === INSTALL).percent, 30);
    assert.equal(s.tasks.find((t) => t.id === INSTALL).state, 'running');

    s = reduce(s, { source: 'install', event: { phase: 'finalize', percent: 100 } }, 2000);
    assert.equal(s.tasks.find((t) => t.id === INSTALL).state, 'done');
    assert.equal(activeCount(s), 0);
});

test('install-done failure marks the task failed', () => {
    let s = reduce(emptyState, { source: 'install', event: { phase: 'deps', percent: 60 } }, 1000);
    s = reduce(s, { source: 'install-done', ok: false, message: 'clone failed' }, 1500);
    const task = s.tasks.find((t) => t.id === INSTALL);
    assert.equal(task.state, 'failed');
});

test('package events derive percent from done/total and clear on done', () => {
    let s = reduce(
        emptyState,
        { source: 'package', event: { type: 'item', done: 1, total: 4, title: 'P1' } },
        1000
    );
    assert.equal(s.tasks[0].percent, 25);
    s = reduce(s, { source: 'package', event: { type: 'done' } }, 1200);
    assert.equal(s.tasks.find((t) => t.kind === 'package').state, 'done');
});

test('backup dock is trigger-based: scan events never create a task', () => {
    let s = reduce(emptyState, { source: 'backup', event: { type: 'scan-start' } }, 1000);
    s = reduce(s, { source: 'backup', event: { type: 'scan', files: 90819, bytes: 7e9 } }, 1100);
    s = reduce(s, { source: 'backup', event: { type: 'scan-done', files: 90819, bytes: 7e9 } }, 1200);
    s = reduce(s, { source: 'backup', event: { type: 'log', line: 'x' } }, 1300);
    assert.equal(s.tasks.length, 0);
});

test('backup run events create the task, keep the stage label through progress, finish on done', () => {
    let s = reduce(
        emptyState,
        { source: 'backup', event: { type: 'stage', stage: 'copy', label: '备份环境', totalFiles: 200 } },
        1000
    );
    assert.equal(s.tasks.length, 1);
    assert.equal(s.tasks[0].label, '备份环境');
    assert.equal(s.tasks[0].state, 'running');
    s = reduce(s, { source: 'backup', event: { type: 'progress', copied: 100, totalFiles: 200 } }, 1500);
    assert.equal(s.tasks[0].percent, 50);
    assert.equal(s.tasks[0].label, '备份环境');
    s = reduce(s, { source: 'backup', event: { type: 'done', ok: true } }, 2000);
    assert.equal(s.tasks[0].state, 'done');
    assert.equal(s.tasks[0].label, '备份环境');
});

test('env task id keys start/done pairs', () => {
    let s = reduce(
        emptyState,
        { source: 'env', event: { taskId: 'e1', type: 'start', label: 'pip install' } },
        1000
    );
    assert.equal(activeCount(s), 1);
    s = reduce(s, { source: 'env', event: { taskId: 'e1', type: 'done', ok: true } }, 2000);
    assert.equal(activeCount(s), 0);
});

test('env events flagged dock:false stay out of the background dock', () => {
    let s = reduce(
        emptyState,
        { source: 'env', event: { taskId: 'check-1', type: 'start', label: 'pip check', dock: false } },
        1000
    );
    s = reduce(
        s,
        {
            source: 'env',
            event: { taskId: 'check-1', type: 'done', ok: true, code: 'OK', dock: false }
        },
        1500
    );
    assert.equal(s.tasks.length, 0);
});

test('partially failed package update marks the task failed', () => {
    let p = reduce(emptyState, { source: 'package', event: { type: 'item', done: 1, total: 2 } }, 2000);
    p = reduce(p, { source: 'package', event: { type: 'done', failed: 1 } }, 2500);
    assert.equal(p.tasks.find((t) => t.kind === 'package').state, 'failed');
});

test('multiple concurrent tasks coexist and are keyed independently', () => {
    let s = reduce(emptyState, { source: 'install', event: { phase: 'clone', percent: 10 } }, 1000);
    s = reduce(s, { source: 'env', event: { taskId: 'e1', type: 'start', label: 'pip install' } }, 1100);
    assert.equal(activeCount(s), 2);
});

test('a completed task is pruned after the 5s feedback window', () => {
    let s = reduce(emptyState, { source: 'install', event: { phase: 'finalize', percent: 100 } }, 1000);
    // A later action just before the window keeps the finished task around…
    s = reduce(s, { source: 'env', event: { taskId: 'e9', type: 'start', label: 'x' } }, 5999);
    assert.ok(
        s.tasks.find((t) => t.id === INSTALL),
        'install should still be inside the window'
    );
    // …and once past it the finished task is pruned.
    s = reduce(s, { source: 'env', event: { taskId: 'e9', type: 'log', line: 'tick' } }, 6001);
    assert.ok(!s.tasks.find((t) => t.id === INSTALL), 'install should be pruned');
});

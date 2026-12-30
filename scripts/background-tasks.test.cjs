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

test('extension install per-url tasks with indeterminate->done', () => {
    let s = reduce(
        emptyState,
        { source: 'extension', event: { url: 'https://github.com/a/b', stage: 'clone', percent: 20 } },
        1000
    );
    assert.equal(activeCount(s), 1);
    s = reduce(
        s,
        { source: 'extension', event: { url: 'https://github.com/a/b', stage: 'done', percent: 100 } },
        1500
    );
    assert.equal(activeCount(s), 0);
});

test('failed extension install and partially failed package update mark tasks failed', () => {
    let s = reduce(
        emptyState,
        { source: 'extension', event: { url: 'https://github.com/a/b', stage: 'clone', percent: 40 } },
        1000
    );
    s = reduce(
        s,
        {
            source: 'extension',
            event: {
                url: 'https://github.com/a/b',
                stage: 'failed',
                percent: 40,
                message: 'clone failed'
            }
        },
        1500
    );
    const ext = s.tasks.find((t) => t.id === 'ext:https://github.com/a/b');
    assert.equal(ext.state, 'failed');
    assert.equal(ext.detail, 'clone failed');
    assert.equal(activeCount(s), 0);

    let p = reduce(emptyState, { source: 'package', event: { type: 'item', done: 1, total: 2 } }, 2000);
    p = reduce(p, { source: 'package', event: { type: 'done', failed: 1 } }, 2500);
    assert.equal(p.tasks.find((t) => t.kind === 'package').state, 'failed');
});

test('extension update progress tracks single and batch tasks through failure/done', () => {
    let s = reduce(
        emptyState,
        {
            source: 'extension-update',
            event: {
                taskId: 'single:Plug:1',
                mode: 'single',
                dirName: 'Plug',
                stage: 'prepare',
                percent: 5
            }
        },
        1000
    );
    assert.equal(activeCount(s), 1);
    assert.equal(s.tasks[0].labelKey, 'tasks.updatePlugin');
    assert.deepEqual(s.tasks[0].labelVars, { name: 'Plug' });

    s = reduce(
        s,
        {
            source: 'extension-update',
            event: {
                taskId: 'single:Plug:1',
                mode: 'single',
                dirName: 'Plug',
                stage: 'failed',
                percent: 58,
                ok: false,
                message: 'fetch failed'
            }
        },
        1200
    );
    assert.equal(s.tasks[0].state, 'failed');
    assert.equal(s.tasks[0].detail, 'fetch failed');

    s = reduce(
        s,
        {
            source: 'extension-update',
            event: {
                taskId: 'batch:2',
                mode: 'batch',
                dirName: 'B',
                stage: 'deps',
                percent: 75,
                index: 2,
                total: 2
            }
        },
        1300
    );
    const batch = s.tasks.find((t) => t.id === 'ext:batch:2');
    assert.equal(batch.labelKey, 'tasks.updatePlugins');
    assert.deepEqual(batch.labelVars, { index: 2, total: 2 });
    assert.equal(batch.percent, 75);
    assert.equal(batch.detail, 'B');

    s = reduce(
        s,
        {
            source: 'extension-update',
            event: {
                taskId: 'batch:2',
                mode: 'batch',
                dirName: '',
                stage: 'done',
                percent: 100,
                index: 2,
                total: 2,
                ok: true
            }
        },
        1400
    );
    assert.equal(s.tasks.find((t) => t.id === 'ext:batch:2').state, 'done');
    assert.equal(s.tasks.find((t) => t.id === 'ext:batch:2').percent, 100);
});

test('multiple concurrent tasks coexist and are keyed independently', () => {
    let s = reduce(emptyState, { source: 'install', event: { phase: 'clone', percent: 10 } }, 1000);
    s = reduce(s, { source: 'extension', event: { url: 'u1', stage: 'deps', percent: 60 } }, 1100);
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

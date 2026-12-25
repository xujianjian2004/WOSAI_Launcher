'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const snap = require('../electron/env-snapshot.cjs');

const FULL = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);

function baseSnapshot(overrides = {}) {
    return {
        version: 1,
        created: new Date('2026-12-25T10:00:00Z').toISOString(),
        source: 'manual',
        core: { commit: FULL, branch: 'master' },
        nodes: [{ name: 'ComfyUI-Example', enabled: true, url: 'https://github.com/x/y', commit: OTHER }],
        packages: ['torch==2.5.1'],
        ...overrides
    };
}

function parseRoundTrip(s) {
    return snap.parseSnapshot(snap.serializeSnapshot(s));
}

test('parse accepts a well-formed snapshot and round-trips', () => {
    const parsed = parseRoundTrip(baseSnapshot());
    assert.equal(parsed.version, 1);
    assert.equal(parsed.core.commit, FULL);
    assert.equal(parsed.nodes[0].name, 'ComfyUI-Example');
    assert.equal(parsed.packages[0], 'torch==2.5.1');
});

test('parse rejects: bad version / created / source / core', () => {
    assert.throws(() => snap.parseSnapshot(JSON.stringify(baseSnapshot({ version: 2 }))), /版本/);
    assert.throws(() => snap.parseSnapshot(JSON.stringify({ ...baseSnapshot(), created: 'nope' })), /时间/);
    assert.throws(() => snap.parseSnapshot(JSON.stringify({ ...baseSnapshot(), source: 'evil' })), /来源/);
    assert.throws(
        () =>
            snap.parseSnapshot(
                JSON.stringify({ ...baseSnapshot(), core: { commit: 'abc123', branch: 'x' } })
            ),
        /核心 commit/
    );
});

test('parse rejects unsafe node names, urls and dupes', () => {
    const badName = { ...baseSnapshot().nodes[0], name: '..\\evil' };
    assert.throws(() => parseRoundTrip({ ...baseSnapshot(), nodes: [badName] }), /节点无效/);
    const badUrl = { ...baseSnapshot().nodes[0], url: 'ext::sh -c whoami' };
    assert.throws(() => parseRoundTrip({ ...baseSnapshot(), nodes: [badUrl] }), /节点无效/);
    const dupe = [baseSnapshot().nodes[0], { ...baseSnapshot().nodes[0], name: 'comfyui-example' }];
    assert.throws(() => parseRoundTrip({ ...baseSnapshot(), nodes: dupe }), /重名/);
});

test('parse rejects pip option smuggling but allows -e editable lines', () => {
    assert.throws(
        () => parseRoundTrip({ ...baseSnapshot(), packages: ['--index-url=http://evil'] }),
        /pip 行/
    );
    assert.throws(() => parseRoundTrip({ ...baseSnapshot(), packages: ['ok==1\0bad'] }), /pip 行/);
    const ok = parseRoundTrip({
        ...baseSnapshot(),
        packages: ['-e git+https://github.com/x/y#egg=z', 'ok==1']
    });
    assert.equal(ok.packages.length, 2);
});

test('serialize is deterministic (sorted nodes and packages)', () => {
    const a = snap.serializeSnapshot(
        baseSnapshot({
            nodes: [
                { name: 'Zeta', enabled: true, url: '', commit: '' },
                { name: 'Alpha', enabled: false, url: '', commit: '' }
            ],
            packages: ['z==1', 'a==2']
        })
    );
    const b = snap.serializeSnapshot(
        baseSnapshot({
            nodes: [
                { name: 'Alpha', enabled: false, url: '', commit: '' },
                { name: 'Zeta', enabled: true, url: '', commit: '' }
            ],
            packages: ['a==2', 'z==1']
        })
    );
    assert.equal(a, b);
    assert.match(a, /"packages": \[\s+"a==2"/);
});

test('file names are generated, validated and reject traversal', () => {
    const file = snap.snapshotFileName('2026-12-25T10:00:00Z');
    assert.ok(snap.isSnapshotFileName(file), file);
    assert.equal(snap.isSnapshotFileName('../evil.json'), false);
    assert.equal(snap.isSnapshotFileName('snap-99999999-999999-zzzz.json'), false);
});

test('restore plan: core checkout, node checkout, enable/disable, missing', () => {
    const snapshot = parseRoundTrip(
        baseSnapshot({
            nodes: [
                { name: 'Gone', enabled: true, url: 'https://github.com/a/gone', commit: OTHER },
                { name: 'Stale', enabled: true, url: 'https://github.com/a/stale', commit: FULL },
                { name: 'Current', enabled: true, url: '', commit: OTHER }
            ]
        })
    );
    const current = {
        coreCommit: 'c'.repeat(40),
        nodes: [
            { name: 'Stale', dirName: 'Stale.disabled', enabled: false, isGit: true, hash: 'd'.repeat(40) },
            { name: 'Current', dirName: 'Current', enabled: true, isGit: true, hash: OTHER }
        ]
    };
    const plan = snap.buildRestorePlan(snapshot, current);
    assert.equal(plan.coreCheckout, FULL);
    assert.deepEqual(plan.missing, ['Gone']);
    const stale = plan.nodeActions.find((a) => a.name === 'Stale');
    assert.deepEqual(stale.actions.sort(), ['checkout', 'enable']);
    const same = plan.nodeActions.find((a) => a.name === 'Current');
    assert.equal(same, undefined, 'already-at-commit enabled node needs no action');
});

test('restore plan: core already at commit or unrecorded is a no-op', () => {
    const same = snap.buildRestorePlan(parseRoundTrip(baseSnapshot()), { coreCommit: FULL, nodes: [] });
    assert.equal(same.coreCheckout, '');
    assert.equal(same.coreReason, 'already');
    const blank = snap.buildRestorePlan(parseRoundTrip(baseSnapshot({ core: { commit: '', branch: '' } })), {
        coreCommit: FULL,
        nodes: []
    });
    assert.equal(blank.coreCheckout, '');
    assert.equal(blank.coreReason, 'not-recorded');
});

test('restore lock blocks a second concurrent restore per root', () => {
    const release = snap.markRestoring('D:\\ComfyPack');
    assert.equal(snap.isRestoring('d:\\comfypack'), true, 'keys compare case-insensitively');
    assert.throws(() => snap.markRestoring('D:\\ComfyPack'), /正在恢复/);
    assert.equal(snap.isRestoring('D:\\OtherPack'), false);
    snap.assertIdle('D:\\OtherPack');
    assert.throws(() => snap.assertIdle('D:\\ComfyPack'), /正在恢复/);
    release();
    assert.equal(snap.isRestoring('D:\\ComfyPack'), false);
    snap.assertIdle('D:\\ComfyPack');
});

test('summarize trims a snapshot to the list UI fields', () => {
    const full = parseRoundTrip(baseSnapshot());
    const row = snap.summarize('snap-20261225-100000-abcd.json', full, '');
    assert.equal(row.file, 'snap-20261225-100000-abcd.json');
    assert.equal(row.error, '');
    assert.equal(row.source, 'manual');
    assert.deepEqual(row.core, { commit: FULL, branch: 'master' });
    assert.equal(row.nodeCount, 1);
    assert.equal(row.packageCount, 1);
    assert.equal(row.packages, undefined, 'no heavy arrays leaked to the list');
    assert.equal(row.nodes, undefined);
});

test('summarize renders an invalid entry as an error row', () => {
    const row = snap.summarize('snap-20261225-100000-abcd.json', null, '快照不是合法 JSON');
    assert.equal(row.error, '快照不是合法 JSON');
    assert.equal(row.nodeCount, 0);
    assert.deepEqual(row.core, { commit: '', branch: '' });
});

test('assembleSnapshot re-validates: junk is dropped or refused', () => {
    const built = snap.assembleSnapshot({
        core: { commit: FULL, branch: 'master' },
        items: [
            { name: 'Good', enabled: true, isGit: true, remote: 'https://github.com/a/b', hash: OTHER },
            { name: 'BadUrl', enabled: true, isGit: true, remote: 'ext::sh', hash: OTHER },
            { name: 'ShortHash', enabled: true, isGit: true, remote: '', hash: 'abc1234' },
            { name: 'NotGit', enabled: true, isGit: false, remote: '', hash: '' }
        ],
        packages: ['ok==1', '--evil', 'has space ok==2'],
        note: '',
        source: 'manual'
    });
    assert.equal(built.nodes.length, 3, 'git nodes kept; non-git skipped');
    assert.equal(built.nodes.find((n) => n.name === 'BadUrl').url, '', 'unsafe url emptied');
    assert.equal(built.nodes.find((n) => n.name === 'ShortHash').commit, '', 'short hash not pinned');
    assert.deepEqual(
        built.packages.filter((p) => p.startsWith('-')),
        [],
        'option lines dropped'
    );
    assert.throws(
        () =>
            snap.assembleSnapshot({
                core: { commit: 'nope', branch: 'x' },
                items: [],
                packages: [],
                source: 'manual'
            }),
        /核心 commit/
    );
});

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const m = require('../electron/package-manifest.cjs');

function validManifest(overrides = {}) {
    return {
        manifest_version: 1,
        id: 'demo.pack',
        name: 'Demo 整合包',
        items: [
            {
                id: 'p1',
                kind: 'plugin',
                title: 'Manager',
                action: 'install',
                url: 'https://github.com/ltdrdata/ComfyUI-Manager',
                spec: 'ComfyUI-Manager'
            }
        ],
        ...overrides
    };
}

test('parseManifest accepts a well-formed manifest', () => {
    const parsed = m.parseManifest(validManifest());
    assert.equal(parsed.id, 'demo.pack');
    assert.equal(parsed.items.length, 1);
});

test('parseManifest rejects unsupported schema version', () => {
    assert.throws(() => m.parseManifest(validManifest({ manifest_version: 99 })), /超出本启动器支持/);
});

test('parseManifest rejects a non-https model download url', () => {
    const manifest = validManifest({
        items: [
            {
                id: 'm1',
                kind: 'model',
                title: 'ck',
                dest: { filename: 'x.safetensors', category: 'checkpoints' },
                links: [{ url: 'http://evil/x' }]
            }
        ]
    });
    assert.throws(() => m.parseManifest(manifest), /必须是 https/);
});

test('parseManifest rejects path traversal in model filename', () => {
    const manifest = validManifest({
        items: [
            {
                id: 'm1',
                kind: 'model',
                title: 'ck',
                dest: { filename: '../evil.bin', category: 'checkpoints' }
            }
        ]
    });
    assert.throws(() => m.parseManifest(manifest), /dest.filename 非法/);
});

test('parseManifest rejects shell metacharacters in dependency spec', () => {
    const manifest = validManifest({
        items: [{ id: 'd1', kind: 'dependency', title: 'deps', packages: [{ spec: 'foo; rm -rf /' }] }]
    });
    assert.throws(() => m.parseManifest(manifest), /非法字符/);
});

test('canonical sha256 is stable across key order and BOM-free', () => {
    const a = m.canonicalSha256({ b: 1, a: 2 });
    const b = m.canonicalSha256({ a: 2, b: 1 });
    assert.equal(a, b);
    // sha256 field itself is excluded from the hash.
    assert.equal(m.canonicalSha256({ a: 1, sha256: 'whatever' }), m.canonicalSha256({ a: 1 }));
});

test('verifyIntegrity reports mismatch with the recomputed value', () => {
    const manifest = { manifest_version: 1, id: 'x', name: 'x', items: [], sha256: 'deadbeef' };
    const res = m.verifyIntegrity(manifest);
    assert.equal(res.ok, false);
    assert.equal(res.actual, m.canonicalSha256(manifest));
});

test('version comparison handles v-prefix and nightly', () => {
    assert.equal(m.compareVersions('v0.27.4', '0.27.4'), 0);
    assert.equal(m.compareVersions('0.27.4', '0.27.5'), -1);
    assert.equal(m.compareVersions('nightly', '0.1'), -1);
});

test('plugin install diff: missing -> to_apply, present -> satisfied', () => {
    const parsed = m.parseManifest(validManifest());
    const empty = m.diffManifest(parsed, { plugins: [] });
    assert.equal(empty.results[0].status, m.STATUS.toApply);
    const have = m.diffManifest(parsed, {
        plugins: [
            {
                dirName: 'ComfyUI-Manager',
                url: 'https://github.com/ltdrdata/ComfyUI-Manager.git',
                enabled: true
            }
        ]
    });
    assert.equal(have.results[0].status, m.STATUS.satisfied);
});

test('frozen packages never auto-apply', () => {
    const parsed = m.parseManifest(
        validManifest({
            items: [{ id: 'd', kind: 'dependency', title: 'torch', packages: [{ spec: 'torch==2.2.0' }] }]
        })
    );
    const res = m.diffManifest(parsed, { packages: [] });
    assert.equal(res.results[0].status, m.STATUS.manualRequired);
    assert.equal(res.results[0].reason, 'frozen_package');
});

test('dependency diff distinguishes present vs missing', () => {
    const parsed = m.parseManifest(
        validManifest({
            items: [{ id: 'd', kind: 'dependency', title: 'deps', packages: [{ spec: 'numpy-stuff>=1.0' }] }]
        })
    );
    assert.equal(m.diffManifest(parsed, { packages: [] }).results[0].status, m.STATUS.toApply);
    assert.equal(
        m.diffManifest(parsed, { packages: [{ name: 'numpy-stuff', version: '1.2' }] }).results[0].status,
        m.STATUS.satisfied
    );
});

test('package_target channel uses word-boundary matching (v9 != v19)', () => {
    assert.equal(m.matchesPackageTarget({ channel: 'v9' }, 'my-v9-pack').ok, true);
    assert.equal(m.matchesPackageTarget({ channel: 'v9' }, 'my-v19-pack').ok, false);
});

test('core commit mode satisfied when local head starts with ref', () => {
    const parsed = m.parseManifest(
        validManifest({
            items: [{ id: 'c', kind: 'core', title: 'kernel', selection: { mode: 'commit', ref: 'abc1234' } }]
        })
    );
    assert.equal(
        m.diffManifest(parsed, { core: { currentRef: 'abc1234def5678' } }).results[0].status,
        m.STATUS.satisfied
    );
    assert.equal(
        m.diffManifest(parsed, { core: { currentRef: 'ffffffff' } }).results[0].status,
        m.STATUS.toApply
    );
});

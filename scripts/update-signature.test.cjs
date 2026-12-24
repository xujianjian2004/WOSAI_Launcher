'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

const signature = require('../electron/update-signature.cjs');
const signing = require('../scripts/update-signing.cjs');
const update = require('../electron/update-service.cjs');

// Ephemeral keypair stands in for the real signing key so the chain is exercised
// without depending on on-disk material. publicKeys is injected everywhere.
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const PUB = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const OTHER = crypto
    .generateKeyPairSync('ed25519')
    .publicKey.export({ format: 'der', type: 'spki' })
    .toString('base64');

function makeManifestBytes(over = {}) {
    return signing.buildUpdateManifest({
        version: '1.2.0',
        tag: 'v1.2.0',
        date: '20261222',
        assets: [
            {
                name: 'WOSAI_Launcher_portable_1.2.0_windows_x64_20261222.zip',
                sha256: 'cd'.repeat(32),
                size: 654321
            },
            { name: 'WOSAI_Launcher_1.2.0_windows_x64_20261222.exe', sha256: 'ab'.repeat(32), size: 123456 }
        ],
        ...over
    });
}
const MANIFEST_BYTES = makeManifestBytes();
const SIG = signing.signManifestBytes(MANIFEST_BYTES, privateKey);

const res = (buf) => ({ ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => buf });
function fakeFetch(manifestBuf, sigBuf) {
    return async (url) => {
        if (String(url).endsWith('update-manifest.json'))
            return res(manifestBuf === undefined ? MANIFEST_BYTES : manifestBuf);
        if (String(url).endsWith('update-manifest.json.sig'))
            return res(sigBuf === undefined ? Buffer.from(SIG) : sigBuf);
        return { ok: false, status: 404, arrayBuffer: async () => Buffer.alloc(0) };
    };
}
const BASE = {
    version: '1.2.0',
    tag: 'v1.2.0',
    official: true,
    channel: 'stable',
    notes: '',
    publishedAt: '',
    assets: [
        { name: 'x.exe', url: 'https://github.com/o/r/releases/download/v1.2.0/x.exe', size: 1, sha256: '' }
    ]
};

test('canonicalJson sorts keys; buildUpdateManifest sorts assets by name', () => {
    assert.equal(signing.canonicalJson({ b: 1, a: 2, c: { y: 1, x: 2 } }), '{"a":2,"b":1,"c":{"x":2,"y":1}}');
    const parsed = JSON.parse(MANIFEST_BYTES.toString());
    assert.deepEqual(
        parsed.assets.map((a) => a.name),
        [
            'WOSAI_Launcher_1.2.0_windows_x64_20261222.exe',
            'WOSAI_Launcher_portable_1.2.0_windows_x64_20261222.zip'
        ]
    );
    assert.equal(parsed.kind, 'wosai-update-manifest');
});

test('verifyManifest accepts a signature from a trusted key (primary or backup)', () => {
    assert.equal(signature.verifyManifest(MANIFEST_BYTES, SIG, [PUB]).version, '1.2.0');
    // Backup slot: trusted even when listed second among several keys.
    assert.equal(signature.verifyManifest(MANIFEST_BYTES, SIG, [OTHER, PUB]).version, '1.2.0');
});

test('verifyManifest rejects tampered bytes and unknown keys', () => {
    assert.throws(
        () =>
            signature.verifyManifest(Buffer.from(MANIFEST_BYTES.toString().replace('1.2.0', '9.9.9')), SIG, [
                PUB
            ]),
        { code: 'SIGNATURE_INVALID' }
    );
    assert.throws(() => signature.verifyManifest(MANIFEST_BYTES, SIG, [OTHER]), {
        code: 'SIGNATURE_INVALID'
    });
    assert.throws(() => signature.verifyManifest(MANIFEST_BYTES, '', [PUB]), { code: 'SIGNATURE_INVALID' });
});

test('verifyManifest rejects a well-signed but structurally invalid manifest', () => {
    const bad = signing.buildUpdateManifest({
        version: '1.2.0',
        tag: 'v1.2.0',
        assets: [{ name: 'a.exe', sha256: 'nothex', size: 5 }]
    });
    const badSig = signing.signManifestBytes(bad, privateKey);
    assert.throws(() => signature.verifyManifest(bad, badSig, [PUB]), { code: 'BAD_MANIFEST' });
});

test('assertManifestFresh binds the tag and blocks a non-newer (rollback) manifest', () => {
    const m = { kind: 'wosai-update-manifest', version: '1.2.0', tag: 'v1.2.0', assets: [] };
    assert.doesNotThrow(() =>
        signature.assertManifestFresh(m, { tag: 'v1.2.0', isNewer: update.isNewer, currentVersion: '1.0.0' })
    );
    assert.throws(
        () =>
            signature.assertManifestFresh(m, {
                tag: 'v1.3.0',
                isNewer: update.isNewer,
                currentVersion: '1.0.0'
            }),
        { code: 'MANIFEST_TAG_MISMATCH' }
    );
    assert.throws(
        () =>
            signature.assertManifestFresh(m, {
                tag: 'v1.2.0',
                isNewer: update.isNewer,
                currentVersion: '1.2.0'
            }),
        { code: 'MANIFEST_NOT_NEWER' }
    );
});

test('manifestAssetsToDownloads rebuilds canonical GitHub release URLs', () => {
    const list = signature.manifestAssetsToDownloads(JSON.parse(MANIFEST_BYTES.toString()), {
        owner: 'o',
        repo: 'r',
        tag: 'v1.2.0'
    });
    assert.ok(list.every((a) => a.url.startsWith('https://github.com/o/r/releases/download/v1.2.0/')));
    assert.match(list.find((a) => a.name.endsWith('.exe')).sha256, /^ab{0}[0-9a-f]+$/);
});

test('resolveRelease uses the signed manifest: sha256 present + canonical url', async () => {
    const r = await update.resolveRelease({
        channel: 'stable',
        currentVersion: '1.0.0',
        deps: { baseRelease: BASE, fetch: fakeFetch(), publicKeys: [PUB], enforce: true }
    });
    assert.equal(r.signed, true);
    const exe = r.assets.find((a) => a.name.endsWith('.exe'));
    assert.equal(exe.sha256, 'ab'.repeat(32));
    assert.ok(exe.url.includes('/releases/download/v1.2.0/'));
});

test('resolveRelease falls back to the index path when no manifest exists (enforce off)', async () => {
    const r = await update.resolveRelease({
        channel: 'stable',
        currentVersion: '1.0.0',
        deps: {
            baseRelease: BASE,
            fetch: () => Promise.reject(Object.assign(new Error('404'), { status: 404 })),
            publicKeys: [PUB],
            enforce: false
        }
    });
    assert.equal(r.signed, false);
    assert.deepEqual(r.assets, BASE.assets);
});

test('resolveRelease hard-stops when enforced and the manifest is missing', async () => {
    await assert.rejects(
        () =>
            update.resolveRelease({
                channel: 'stable',
                currentVersion: '1.0.0',
                deps: {
                    baseRelease: BASE,
                    fetch: () => Promise.reject(Object.assign(new Error('404'), { status: 404 })),
                    publicKeys: [PUB],
                    enforce: true
                }
            }),
        { code: 'NO_MANIFEST' }
    );
});

test('resolveRelease hard-stops when enforced and the signature is invalid', async () => {
    await assert.rejects(
        () =>
            update.resolveRelease({
                channel: 'stable',
                currentVersion: '1.0.0',
                deps: {
                    baseRelease: BASE,
                    fetch: fakeFetch(undefined, Buffer.from('notarealsignature')),
                    publicKeys: [PUB],
                    enforce: true
                }
            }),
        { code: 'SIGNATURE_INVALID' }
    );
    // Opportunistic mode tolerates the same invalid signature and falls back.
    const r = await update.resolveRelease({
        channel: 'stable',
        currentVersion: '1.0.0',
        deps: {
            baseRelease: BASE,
            fetch: fakeFetch(undefined, Buffer.from('notarealsignature')),
            publicKeys: [PUB],
            enforce: false
        }
    });
    assert.equal(r.signed, false);
});

test('resolveRelease refuses a replayed manifest bound to a different tag', async () => {
    const replayed = makeManifestBytes({ tag: 'v1.1.0', version: '1.1.0' });
    const replayedSig = signing.signManifestBytes(replayed, privateKey);
    await assert.rejects(
        () =>
            update.resolveRelease({
                channel: 'stable',
                currentVersion: '1.0.0',
                deps: {
                    baseRelease: BASE,
                    fetch: fakeFetch(replayed, replayedSig),
                    publicKeys: [PUB],
                    enforce: true
                }
            }),
        { code: 'MANIFEST_TAG_MISMATCH' }
    );
});

test('private signing key must live outside the repository', () => {
    assert.throws(
        () => signing.assertOutsideRepo(path.join(signing.root, 'keys', 'update-signing-primary.key')),
        /之外|outside/
    );
    const outside = path.join(
        process.env.LOCALAPPDATA || 'C:\\Users\\x\\AppData\\Local',
        'wosai-launcher',
        'signing',
        'update-signing-primary.key'
    );
    assert.equal(signing.assertOutsideRepo(outside), path.resolve(outside));
});

// applyPendingUpdate must re-hash the staged exe against pending.expectedSha256
// BEFORE promoting it — a file swapped between download and boot must not install.
test('applyPendingUpdate refuses to promote a staged exe whose digest no longer matches', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-apply-'));
    try {
        const stagedExe = path.join(dir, 'update.exe');
        const currentExe = path.join(dir, 'launcher.exe');
        fs.writeFileSync(stagedExe, 'TAMPERED-PAYLOAD');
        fs.writeFileSync(currentExe, 'ORIGINAL-EXE');
        fs.writeFileSync(
            path.join(dir, 'pending.json'),
            JSON.stringify({ stagedExe, version: '9.9.9', expectedSha256: 'ab'.repeat(32) })
        );
        const applied = await update.applyPendingUpdate({ stagedExe, currentExe, log: () => {} });
        assert.equal(applied, false);
        assert.equal(fs.readFileSync(currentExe, 'utf8'), 'ORIGINAL-EXE', 'live exe must be untouched');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('applyPendingUpdate promotes when the staged digest matches pending', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-apply-'));
    try {
        const stagedExe = path.join(dir, 'update.exe');
        const currentExe = path.join(dir, 'launcher.exe');
        fs.writeFileSync(stagedExe, 'GOOD-PAYLOAD');
        fs.writeFileSync(currentExe, 'ORIGINAL-EXE');
        const good = crypto.createHash('sha256').update('GOOD-PAYLOAD').digest('hex');
        fs.writeFileSync(
            path.join(dir, 'pending.json'),
            JSON.stringify({ stagedExe, version: '9.9.9', expectedSha256: good })
        );
        const applied = await update.applyPendingUpdate({ stagedExe, currentExe, log: () => {} });
        assert.equal(applied, true);
        assert.equal(fs.readFileSync(currentExe, 'utf8'), 'GOOD-PAYLOAD');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

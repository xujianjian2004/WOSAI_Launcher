'use strict';

/**
 * Launcher self-update signature trust anchor (Ed25519).
 *
 * A published release carries a small signed manifest, `update-manifest.json`,
 * that is the authoritative list of update assets (name / sha256 / size) bound
 * to a specific tag. `update-manifest.json.sig` is a detached Ed25519 signature
 * over the manifest's exact bytes. The launcher trusts that manifest only if it
 * verifies against one of the public keys embedded here — so whoever controls a
 * release mirror / the network path can no longer fabricate an update without
 * the private signing key.
 *
 * This module is intentionally pure (no Electron, no network) so the whole trust
 * decision is unit-testable and shared by update-service.cjs and the publish
 * scripts' self-check.
 *
 * rollout status: the keypair embedded below is a TEST pair. The chain is fully
 * wired and tested, but ENFORCE_UPDATE_SIGNATURE stays false until a real keypair
 * is provisioned (see docs/Signing.md). While false a valid signed manifest is
 * used when present, and a missing/invalid one falls back to the existing
 * (hardened) index + sha256 path rather than refusing to update. Flipping it to
 * true makes a missing OR invalid manifest a HARD STOP with no bypass.
 */

const crypto = require('node:crypto');

// Two trusted Ed25519 public keys (SPKI DER, base64). Primary is used for routine
// releases; backup exists so the primary can be rotated without bricking updates
// for clients pinned to the old key. A manifest is accepted if it validates under
// EITHER key.
const UPDATE_PUBLIC_KEYS = [
    // TEST primary — replace with the production primary when enforcing.
    'MCowBQYDK2VwAyEAre2L7+YVC8nzYzQjmEinpU55/nNkkPhnb2Fl8+UBbAE=',
    // TEST backup — replace with the production backup when enforcing.
    'MCowBQYDK2VwAyEAgcGPkWIlzozbAGlmm4nrBwz3Um2+KqWWtnHMB2wFHc4='
];

// Enforcement switch. false = opportunistic signing (fall back to index+sha on any
// manifest problem); true = strict, refuse to update on a missing/invalid
// signature, no user-facing bypass. Flip to true ONLY after a real keypair is
// published, because enabling it locks already-updated clients into requiring a
// signature forever.
const ENFORCE_UPDATE_SIGNATURE = false;

const MANIFEST_KIND = 'wosai-update-manifest';
const MANIFEST_ASSET = 'update-manifest.json';
const MANIFEST_SIG_ASSET = 'update-manifest.json.sig';

function fail(code, message) {
    throw Object.assign(new Error(message), { code });
}

/** Parse one embedded key; a malformed constant is a build bug, not runtime noise. */
function loadPublicKey(base64) {
    try {
        return crypto.createPublicKey({
            key: Buffer.from(String(base64), 'base64'),
            format: 'der',
            type: 'spki'
        });
    } catch (_error) {
        return null;
    }
}

/**
 * Verify a detached Ed25519 signature over the raw manifest bytes against the
 * embedded public keys. Returns the parsed manifest on success. Throws with code
 * SIGNATURE_INVALID (cryptographic failure / unknown key) or BAD_MANIFEST
 * (well-signed but malformed / wrong kind / missing fields).
 */
function verifyManifest(manifestBytes, sigBase64, publicKeys = UPDATE_PUBLIC_KEYS) {
    const bytes = Buffer.isBuffer(manifestBytes) ? manifestBytes : Buffer.from(manifestBytes);
    let sig;
    try {
        sig = Buffer.from(String(sigBase64).trim(), 'base64');
    } catch (_error) {
        sig = Buffer.alloc(0);
    }
    if (!sig.length) fail('SIGNATURE_INVALID', '缺少更新清单签名');
    let verified = false;
    for (const b64 of publicKeys) {
        const pub = loadPublicKey(b64);
        if (!pub) continue;
        let ok = false;
        try {
            ok = crypto.verify(null, bytes, pub, sig);
        } catch (_error) {
            ok = false;
        }
        if (ok) {
            verified = true;
            break;
        }
    }
    if (!verified) fail('SIGNATURE_INVALID', '更新清单签名校验失败（非受信密钥或内容被篡改）');

    let manifest;
    try {
        manifest = JSON.parse(bytes.toString('utf8'));
    } catch (_error) {
        fail('BAD_MANIFEST', '更新清单不是合法 JSON');
    }
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
        fail('BAD_MANIFEST', '更新清单结构非法');
    if (manifest.kind !== MANIFEST_KIND) fail('BAD_MANIFEST', '更新清单类型不匹配');
    if (!Array.isArray(manifest.assets)) fail('BAD_MANIFEST', '更新清单缺少资产列表');
    for (const asset of manifest.assets) {
        if (
            !asset ||
            typeof asset.name !== 'string' ||
            !asset.name ||
            typeof asset.sha256 !== 'string' ||
            !/^[0-9a-f]{64}$/i.test(asset.sha256) ||
            !Number.isFinite(Number(asset.size)) ||
            Number(asset.size) <= 0
        ) {
            fail('BAD_MANIFEST', '更新清单资产字段不完整');
        }
    }
    return manifest;
}

/**
 * Bind a verified manifest to the release we asked for and the current install.
 * This is what turns "signed" into "safe": without it a validly-signed OLD
 * manifest replayed by a mirror could downgrade a client. The manifest tag must
 * equal the tag the index told us is latest, and its version must be newer than
 * what is installed.
 */
function assertManifestFresh(manifest, { tag, isNewer, currentVersion }) {
    const manifestTag = String(manifest.tag || '');
    const wantTag = String(tag || '');
    if (!wantTag || manifestTag !== wantTag) {
        fail('MANIFEST_TAG_MISMATCH', `更新清单标签(${manifestTag || '空'})与发布(${wantTag || '空'})不一致`);
    }
    const version = String(manifest.version || '');
    if (!version) fail('MANIFEST_TAG_MISMATCH', '更新清单缺少版本号');
    if (typeof isNewer === 'function' && !isNewer(version, currentVersion)) {
        fail('MANIFEST_NOT_NEWER', '更新清单版本不高于当前版本，已拒绝（疑似回滚）');
    }
    return manifest;
}

/**
 * Map manifest assets into the download shape update-service expects, deriving
 * the download URL from the canonical GitHub release path (owner/repo/tag/name)
 * rather than trusting any URL the index supplied. The signing key — not the
 * index — is the anchor, so the endpoint is always the official one.
 */
function manifestAssetsToDownloads(manifest, { owner, repo, tag }) {
    return (manifest.assets || []).map((asset) => ({
        name: asset.name,
        sha256: String(asset.sha256).toLowerCase(),
        size: Number(asset.size) || 0,
        url: `https://github.com/${owner}/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(asset.name)}`
    }));
}

module.exports = {
    UPDATE_PUBLIC_KEYS,
    ENFORCE_UPDATE_SIGNATURE,
    MANIFEST_KIND,
    MANIFEST_ASSET,
    MANIFEST_SIG_ASSET,
    verifyManifest,
    assertManifestFresh,
    manifestAssetsToDownloads
};

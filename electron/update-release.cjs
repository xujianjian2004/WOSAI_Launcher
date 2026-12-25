'use strict';

/** Release discovery, signature verification and trusted download URL policy. */

const { netFetch } = require('./net-fetch.cjs');
const signature = require('./update-signature.cjs');
const compareVersionsImpl = require('./package-manifest.cjs').compareVersions;
const { fail } = require('./shared-util.cjs');

const OWNER = 'xujianjian2004';
const REPO = 'WOSAI_Launcher';
// GitHub is flaky from some networks; walk these until one returns the index.
// The first is the ONLY anchor of trust for release metadata; the mirror is a
// reachability fallback and is treated as untrusted below.
const OFFICIAL_API = 'https://api.github.com';
const API_HOSTS = [OFFICIAL_API, 'https://hub.gitcdn.dev/https://api.github.com'];
// A GitHub release asset's downloadUrl lives on one of these hosts (github.com
// for /releases/download, then a 302 to objects.githubusercontent.com). The
// index is authoritative only for api.github.com, so an attacker who can serve
// the index cannot also point the download at an arbitrary host.
const TRUSTED_DOWNLOAD_HOSTS = new Set([
    'github.com',
    'codeload.github.com',
    'objects.githubusercontent.com'
]);

const STAGING_DIR = '.wosai-update';
const PENDING_FILE = 'pending.json';

// ── pure helpers ──────────────────────────────────────────────────────────────
function compareVersions(a, b) {
    return compareVersionsImpl(a, b);
}

/** True when `latest` is strictly newer than `current` (semver-ish). */
function isNewer(latest, current) {
    if (!latest) return false;
    return compareVersions(String(latest).replace(/^v/i, ''), String(current).replace(/^v/i, '')) > 0;
}

/** Pick the asset that should replace the portable launcher on this platform. */
function pickAsset(assets, { platform = process.platform, arch = 'x64' } = {}) {
    void platform; // reserved for cross-platform asset selection; Windows portable is the only target today
    const list = Array.isArray(assets) ? assets : [];
    const winPortable = list.filter(
        (a) =>
            /\.(exe|zip)$/i.test(a.name || '') &&
            /win|windows|portable/i.test(a.name || '') &&
            (a.name || '').toLowerCase().includes(arch)
    );
    const preferred = winPortable[0] || list.find((a) => /\.(exe|zip)$/i.test(a.name || ''));
    return preferred || null;
}

/**
 * The command-line contract the boot worker looks for. Keeping it a pure function
 * makes the boot-time parser unit-testable.
 */
function buildApplyArgv(stagedExe, oldPid) {
    return ['--wosai-apply-update', String(stagedExe), '--from-pid', String(oldPid)];
}
function parseApplyArgv(argv) {
    const idx = argv.indexOf('--wosai-apply-update');
    if (idx === -1) return null;
    const stagedExe = argv[idx + 1];
    const pidIdx = argv.indexOf('--from-pid');
    const fromPid = pidIdx !== -1 ? Number(argv[pidIdx + 1]) : 0;
    if (!stagedExe) return null;
    return { stagedExe, fromPid: Number.isFinite(fromPid) ? fromPid : 0 };
}

// ── network + integrity ────────────────────────────────────────────────────────
function apiUrls(channel) {
    if (channel && channel !== 'stable') {
        return API_HOSTS.map(
            (host) => `${host}/repos/${OWNER}/${REPO}/releases/tags/${encodeURIComponent(channel)}`
        );
    }
    return API_HOSTS.map((host) => `${host}/repos/${OWNER}/${REPO}/releases/latest`);
}

async function fetchJson(url, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await netFetch(url, {
            headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'WOSAI-Launcher' },
            signal: controller.signal
        });
        if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
        return await res.json();
    } finally {
        clearTimeout(timer);
    }
}

/** Fetch + normalise the release index. Tries each API host in order. */
async function fetchRelease({ channel = 'stable', proxyFetch = fetchJson } = {}) {
    let lastError = null;
    for (const url of apiUrls(channel)) {
        try {
            const raw = await proxyFetch(url);
            const assets = (raw.assets || []).map((a) => ({
                name: a.name,
                url: a.browser_download_url,
                size: Number(a.size) || 0,
                // GitHub has no first-party checksum; it may be embedded in the release
                // body as `sha256=<hex>` next to the asset name — parsed below.
                sha256: extractSha256(raw.body || '', a.name)
            }));
            const version = (raw.tag_name || raw.name || '').replace(/^v/i, '');
            return {
                version,
                tag: raw.tag_name || '',
                channel,
                notes: raw.body || '',
                publishedAt: raw.published_at || '',
                assets,
                sourceUrl: url,
                official: url.startsWith(OFFICIAL_API)
            };
        } catch (error) {
            lastError = error;
        }
    }
    throw Object.assign(new Error(lastError ? lastError.message : 'update index unreachable'), {
        code: 'SOURCE_UNREACHABLE'
    });
}

/**
 * Whether a release asset's download URL points at a host we are willing to
 * take bytes from. The api.github.com index is trusted; a mirror-served index
 * is not, so a rogue index that swaps browser_download_url to attacker.example
 * must be refused rather than downloaded. The user's configured GitHub mirror
 * (mirrorPrefix) is additionally allowed since it is meant to front downloads.
 */
function isTrustedDownloadUrl(rawUrl, mirrorPrefix = '') {
    let parsed;
    try {
        parsed = new URL(String(rawUrl));
    } catch (_error) {
        return false;
    }
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'github.com') {
        // The host alone is not enough: an index served by a mirror (or a tampered
        // fallback host) could point at ANY github.com repository's release asset,
        // with a matching sha256 of its own. Only this project's release path is
        // trusted; the CDN hosts below are reached through github.com's own
        // redirect, so their opaque paths cannot be checked here.
        return parsed.pathname.toLowerCase().startsWith(`/${OWNER}/${REPO}/releases/download/`.toLowerCase());
    }
    if (TRUSTED_DOWNLOAD_HOSTS.has(host)) return true;
    if (mirrorPrefix) {
        try {
            const mirror = new URL(mirrorPrefix);
            if (mirror.protocol === 'https:' && mirror.hostname.toLowerCase() === host) return true;
        } catch (_error) {
            /* bad mirror — the download will just fail later */
        }
    }
    return false;
}

/** Pull a `sha256=<hex>` for a given asset name out of the free-form body. */
function extractSha256(body, assetName) {
    const text = String(body || '');
    const lines = text.split(/\r?\n/);
    const near = lines.find(
        (line) => line.includes(assetName) && /sha256\s*[:=]\s*([0-9a-f]{64})/i.test(line)
    );
    const scoped = near ? near.match(/sha256\s*[:=]\s*([0-9a-f]{64})/i) : null;
    if (scoped) return scoped[1].toLowerCase();
    return '';
}

/** Fetch a small asset as a Buffer (used for the signed manifest + signature). */
async function fetchBinary(url, fetchImpl = netFetch, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetchImpl(url, {
            headers: { 'User-Agent': 'WOSAI-Launcher' },
            signal: controller.signal
        });
        if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
        return Buffer.from(await res.arrayBuffer());
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Resolve the release to update to. Prefers the SIGNED manifest; the Ed25519
 * signature (not the index mirror) is the trust anchor, so when a valid manifest
 * is found we take the authoritative asset list from it and rebuild every
 * download URL from the canonical GitHub release path.
 *
 * Behaviour when the signed path is unavailable (no manifest, wrong signature,
 * tag/replay mismatch) is controlled by ENFORCE_UPDATE_SIGNATURE (overridable via
 * deps.enforce for tests):
 *   - false (rollout default): fall back to the existing index+sha path, marked
 *     signed:false. Updates keep working; the manifest is opportunistic.
 *   - true: throw a stable code. No bypass, no fallback — a release we cannot
 *     verify is a release we refuse to install.
 */
async function resolveRelease({
    channel = 'stable',
    mirrorPrefix = '',
    currentVersion = '',
    deps = {}
} = {}) {
    const fetchImpl = deps.fetch || netFetch;
    const base = deps.baseRelease || (await fetchRelease({ channel, proxyFetch: deps.proxyFetch }));
    const tag = base.tag || (base.version ? 'v' + base.version : '');
    const enforce = deps.enforce !== undefined ? Boolean(deps.enforce) : signature.ENFORCE_UPDATE_SIGNATURE;
    const publicKeys = deps.publicKeys || signature.UPDATE_PUBLIC_KEYS;
    const direct = (name) =>
        `https://github.com/${OWNER}/${REPO}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
    // The signature is the anchor, so the mirror may serve the manifest too — we
    // try the configured mirror first for reachability, then the direct host.
    const candidates = (name) => {
        const url = direct(name);
        return mirrorPrefix ? [mirrorPrefix.replace(/\/$/, '') + '/' + url, url] : [url];
    };
    const firstOk = async (urls) => {
        let lastError = null;
        for (const url of urls) {
            try {
                return await fetchBinary(url, fetchImpl);
            } catch (error) {
                lastError = error;
            }
        }
        throw Object.assign(new Error(lastError ? lastError.message : '无法获取更新清单'), {
            code:
                lastError && lastError.status === 404
                    ? 'NO_MANIFEST'
                    : (lastError && lastError.code) || 'NO_MANIFEST'
        });
    };
    try {
        const manifestBytes = await firstOk(candidates(signature.MANIFEST_ASSET));
        const sigText = (await firstOk(candidates(signature.MANIFEST_SIG_ASSET))).toString('utf8');
        const manifest = signature.verifyManifest(manifestBytes, sigText, publicKeys);
        signature.assertManifestFresh(manifest, { tag, isNewer, currentVersion });
        const assets = signature.manifestAssetsToDownloads(manifest, { owner: OWNER, repo: REPO, tag });
        if (!assets.length) throw Object.assign(new Error('更新清单没有可用资产'), { code: 'BAD_MANIFEST' });
        return {
            signed: true,
            tag,
            version: manifest.version || base.version,
            channel,
            notes: base.notes,
            publishedAt: base.publishedAt,
            assets,
            sourceUrl: direct(signature.MANIFEST_ASSET),
            official: base.official
        };
    } catch (error) {
        if (enforce) {
            throw Object.assign(new Error(error.message || '更新签名校验失败'), {
                code: error.code || 'SIGNATURE_INVALID'
            });
        }
        return Object.assign({}, base, { signed: false });
    }
}

module.exports = {
    OWNER,
    REPO,
    STAGING_DIR,
    PENDING_FILE,
    TRUSTED_DOWNLOAD_HOSTS,
    fail,
    compareVersions,
    isNewer,
    pickAsset,
    apiUrls,
    fetchRelease,
    fetchBinary,
    isTrustedDownloadUrl,
    extractSha256,
    resolveRelease,
    buildApplyArgv,
    parseApplyArgv
};

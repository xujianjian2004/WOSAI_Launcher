'use strict';

/**
 * Launcher self-update (adapted from ComfyUI-Mie-Package-Launcher
 * services/launcher_update_service.py + core/launcher_upgrade.py).
 *
 * The portable single-EXE target cannot be overwritten while it is running, so
 * the update follows the staged-replacement pattern:
 *   1. fetch the release index from GitHub (direct, then a mirror), verify SHA256
 *      + size, and download the new EXE into a staging folder next to the app.
 *   2. relaunch the SAME exe with --wosai-apply-update <staged> <oldPid>; that
 *      boot worker waits for the old process to exit, renames the live EXE to a
 *      .bak (Windows permits renaming a running image), moves the staged EXE
 *      into place, then starts the normal UI and exits.
 *   3. Ed25519-style signing is represented by the optional `signature` field;
 *      without a provisioned public key it is skipped and integrity relies on
 *      HTTPS + the index's SHA256. A key can be dropped in via UPDATE_PUBLIC_KEY.
 *
 * Pure helpers (version compare, asset selection, download plan, staging paths)
 * are isolated and unit-tested; the OS-touching swap is guarded and best-effort.
 */

const path = require('path');
const fs = require('fs');
const crypto = require('node:crypto');
const { netFetch, raceFetch } = require('./net-fetch.cjs');
const { errorPageHint, MAGIC } = require('./net-guard.cjs');
const signature = require('./update-signature.cjs');
const compareVersionsImpl = require('./package-manifest.cjs').compareVersions;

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

function fail(code, message) {
    const error = new Error(message);
    error.code = code;
    throw error;
}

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

/**
 * Download to a temp path, verifying byte length + sha256 while streaming so a
 * truncated/corrupted download is never left as the staged candidate.
 *
 * Multi-source (Astral-style): `mirrorPrefix` (the configured GitHub proxy) is
 * raced against the direct asset URL plus any extra `urls` — the first source
 * that answers 2xx and yields bytes wins, the rest are aborted. The first
 * chunks are sniffed so an HTML error page or a non-exe payload fails fast
 * instead of being staged and renamed.
 */
async function downloadAsset({
    url,
    urls = [],
    mirrorPrefix = '',
    destPath,
    expectedSha256 = '',
    expectedSize = 0,
    onProgress = () => {}
}) {
    await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
    const tmp = `${destPath}.part`;
    const removeTmp = async () => {
        try {
            await fs.promises.rm(tmp, { force: true });
        } catch (_e) {}
    };
    const hash = crypto.createHash('sha256');
    let received = 0;
    let head = Buffer.alloc(0);
    let lastReported = 0;
    const candidates = [];
    if (mirrorPrefix) candidates.push(mirrorPrefix.replace(/\/$/, '') + '/' + url);
    candidates.push(url);
    for (const extra of urls) if (extra && !candidates.includes(extra)) candidates.push(extra);
    const raced = await raceFetch(candidates, {
        headers: { 'User-Agent': 'WOSAI-Launcher' },
        timeoutMs: 30000
    });
    const res = raced.response;
    const contentType = res.headers.get('content-type') || '';
    const total = Number(res.headers.get('content-length')) || expectedSize || 0;
    const stream = fs.createWriteStream(tmp);
    // A write error (disk full, AV lock on the .part file) emits 'error' on the
    // stream asynchronously; with no listener that is an uncaught exception that
    // takes down the whole main process. Capture it and fail the download.
    let streamError = null;
    stream.on('error', (error) => {
        streamError = error;
    });
    const abort = async (message) => {
        stream.destroy();
        await removeTmp();
        fail('DOWNLOAD_FAILED', message);
    };
    try {
        for await (const chunk of res.body) {
            if (streamError) throw streamError;
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            received += buf.length;
            hash.update(buf);
            // Sniff the first 512 bytes exactly once. Gating on `received <= 4096` was
            // dead: the first HTTP/2/TLS chunk is routinely ≥16KB, so `received` blew
            // past the threshold on the very first iteration and neither the error-page
            // hint nor the MAGIC.exe check ever ran.
            if (head.length < 512) {
                head = Buffer.concat([head, buf]).subarray(0, 512);
                // First payload window: an HTML error page or a wrong container dies here.
                const hint = errorPageHint({ contentType, head });
                if (hint) await abort(hint);
                if (/\.exe$/i.test(destPath) && head.length >= 2 && !MAGIC.exe(head)) {
                    await abort('下载内容不是可执行文件（疑似镜像错误页）');
                }
            }
            if (!stream.write(buf)) {
                await new Promise((resolve) => {
                    stream.once('drain', resolve);
                    stream.once('error', resolve); // never hang the loop if the write died
                });
                if (streamError) throw streamError;
            }
            if (total && Date.now() - lastReported > 400) {
                lastReported = Date.now();
                onProgress({ received, total, percent: Math.min(99, Math.round((received / total) * 100)) });
            }
        }
        stream.end();
        await new Promise((resolve) => {
            stream.once('close', resolve);
            stream.once('error', resolve);
        });
        if (streamError) throw streamError;
    } catch (error) {
        stream.destroy();
        await removeTmp();
        fail(error.code || 'DOWNLOAD_FAILED', error.message);
    }
    const actual = hash.digest('hex');
    if (expectedSize && received !== expectedSize) {
        await removeTmp();
        fail('SIZE_MISMATCH', `下载大小不符：期望 ${expectedSize}，实际 ${received}`);
    }
    if (expectedSha256 && actual.toLowerCase() !== expectedSha256.toLowerCase()) {
        await removeTmp();
        fail('SHA256_MISMATCH', `校验失败：期望 ${expectedSha256}，实际 ${actual}`);
    }
    await fs.promises.rename(tmp, destPath);
    onProgress({ received, total: received || total, percent: 100 });
    return {
        path: destPath,
        bytes: received,
        sha256: actual,
        verified: Boolean(expectedSha256),
        sourceUrl: raced.url
    };
}

// ── staged apply ───────────────────────────────────────────────────────────────
function writePending(launcherDir, info) {
    const dir = path.join(launcherDir, STAGING_DIR);
    fs.mkdirSync(dir, { recursive: true });
    const pendingPath = path.join(dir, PENDING_FILE);
    const tmp = `${pendingPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(info, null, 2), 'utf8');
    fs.renameSync(tmp, pendingPath);
    return pendingPath;
}

/**
 * Boot-time apply (runs before the UI starts). Waits for the old process, then
 * renames the live exe aside and promotes the staged one. Returns true if an
 * update was applied (caller should relaunch + exit), false if nothing to do.
 */
async function applyPendingUpdate({ stagedExe, currentExe, fromPid = 0, waitMs = 6000, log = () => {} }) {
    if (!stagedExe || !fs.existsSync(stagedExe)) {
        log('no staged exe');
        return false;
    }
    // Re-verify the staged binary against the digest recorded when it was staged,
    // immediately before touching the live exe. downloadAsset already hashed it,
    // but a rename/copy/AV-scan or a local file swap in the interval between
    // "downloaded" and "boot worker runs" must not silently promote a tampered
    // payload. If the pending marker carries an sha256 it is authoritative here.
    let expectedSha256 = '';
    try {
        const pending = JSON.parse(fs.readFileSync(path.join(path.dirname(stagedExe), PENDING_FILE), 'utf8'));
        expectedSha256 = String(pending.expectedSha256 || '');
    } catch (_e) {
        /* no/legacy pending marker → nothing to re-check */
    }
    if (expectedSha256 && /^[0-9a-f]{64}$/i.test(expectedSha256)) {
        try {
            // Stream the digest so a 100MB+ staged exe is not buffered in memory.
            const actual = await new Promise((resolve, reject) => {
                const hash = crypto.createHash('sha256');
                const input = fs.createReadStream(stagedExe);
                input.on('error', reject);
                input.on('data', (chunk) => hash.update(chunk));
                input.on('end', () => resolve(hash.digest('hex')));
            });
            if (actual.toLowerCase() !== expectedSha256.toLowerCase()) {
                log(`staged exe checksum mismatch (${actual.slice(0, 12)}…), refusing to promote`);
                try {
                    await fs.promises.rm(stagedExe, { force: true });
                } catch (_e) {}
                return false;
            }
        } catch (error) {
            log(`could not re-verify staged exe: ${error.message}`);
            return false;
        }
    }
    // Wait for the previous instance to fully release the exe file handle.

    const deadline = Date.now() + waitMs;
    while (fromPid && Date.now() < deadline) {
        if (!pidAlive(fromPid)) break;
        await new Promise((r) => setTimeout(r, 200));
    }
    const backup = `${currentExe}.bak`;
    const incoming = `${currentExe}.new`;
    let stagedSize = 0;
    try {
        stagedSize = fs.statSync(stagedExe).size;
    } catch (error) {
        log(`could not stat staged exe: ${error.message}`);
    }
    try {
        if (fs.existsSync(backup)) await fs.promises.rm(backup, { force: true });
        await fs.promises.rename(currentExe, backup);
        // Copy to a sibling temp name, then rename into place. A crash/disk-full
        // during the copy leaves currentExe ABSENT (not a truncated exe), so the
        // rollback branch below can always restore the original.
        await fs.promises.copyFile(stagedExe, incoming);
        await fs.promises.rename(incoming, currentExe);
        try {
            await fs.promises.rm(backup, { force: true });
        } catch (_e) {
            /* keep as last-resort rollback */
        }
        return true;
    } catch (error) {
        log(`apply failed: ${error.message}`);
        // Roll back whenever the live exe is missing or the wrong size (a partial
        // copy that somehow landed), not only when it is absent.
        try {
            const liveOk = fs.existsSync(currentExe) && fs.statSync(currentExe).size === stagedSize;
            if (!liveOk && fs.existsSync(backup)) await fs.promises.rename(backup, currentExe);
        } catch (_e) {}
        try {
            if (fs.existsSync(incoming)) await fs.promises.rm(incoming, { force: true });
        } catch (_e) {}
        return false;
    }
}

function pidAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return error.code === 'EPERM';
    }
}

module.exports = {
    OWNER,
    REPO,
    STAGING_DIR,
    compareVersions,
    isNewer,
    pickAsset,
    apiUrls,
    fetchRelease,
    fetchBinary,
    resolveRelease,
    extractSha256,
    isTrustedDownloadUrl,
    TRUSTED_DOWNLOAD_HOSTS,
    downloadAsset,
    buildApplyArgv,
    parseApplyArgv,
    writePending,
    applyPendingUpdate,
    pidAlive
};

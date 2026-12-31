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
 *   3. 发布可附带签名清单（update-manifest.json + .sig，Ed25519，公钥内嵌在
 *      update-signature.cjs）。ENFORCE_UPDATE_SIGNATURE 为 false 时，清单缺失
 *      或校验失败会回退到加固的索引路径：只信任本仓库的 GitHub Release 路径 + SHA256。
 *
 * Pure helpers (version compare, asset selection, download plan, staging paths)
 * are isolated and unit-tested; the OS-touching swap is guarded and best-effort.
 */

const path = require('path');
const fs = require('fs');
const crypto = require('node:crypto');
const { raceFetch } = require('./net-fetch.cjs');
const { errorPageHint, MAGIC } = require('./net-guard.cjs');

const {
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
} = require('./update-release.cjs');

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
                    const done = () => {
                        stream.off('drain', done);
                        stream.off('error', done);
                        resolve();
                    };
                    stream.once('drain', done);
                    stream.once('error', done); // never hang the loop if the write died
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
            const done = () => {
                stream.off('close', done);
                stream.off('error', done);
                resolve();
            };
            stream.once('close', done);
            stream.once('error', done);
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

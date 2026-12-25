'use strict';

// Launcher self-update: check GitHub releases, verify + stage the new EXE, then
// hand off to the boot-time apply worker (see update-service + main.cjs).
const fs = require('fs');
const path = require('path');
const update = require('../update-service.cjs');

let activeDownload = false;
let lastStaged = null;
// Digest of the last successfully staged exe, so update-install can record it in
// the pending marker and the boot worker can re-verify before promoting.
let lastReceipt = null;

module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const { getLauncherDir, sendLog, getMainWindow, getSettings } = ctx;

    const emit = (progress) => {
        const win = getMainWindow();
        if (win && !win.isDestroyed()) win.webContents.send('update-progress', progress);
    };

    function currentVersion() {
        try {
            return require('electron').app.getVersion();
        } catch (_e) {
            return '0.0.0';
        }
    }

    ipcMain.handle('update-check', async () => {
        try {
            const settings = getSettings();
            const channel = settings.updateChannel || 'stable';
            const mirrorPrefix = settings.useGithubMirror ? settings.githubMirrorUrl || '' : '';
            const release = await update.resolveRelease({
                channel,
                mirrorPrefix,
                currentVersion: currentVersion()
            });
            const asset = update.pickAsset(release.assets);
            return {
                ok: true,
                current: currentVersion(),
                latest: release.version,
                hasUpdate: update.isNewer(release.version, currentVersion()),
                channel,
                signed: Boolean(release.signed),
                release: { version: release.version, notes: release.notes, publishedAt: release.publishedAt },
                asset: asset
                    ? { name: asset.name, url: asset.url, size: asset.size, sha256: asset.sha256 }
                    : null
            };
        } catch (error) {
            return { ok: false, code: error.code || 'CHECK_FAILED', message: error.message };
        }
    });

    ipcMain.handle('update-download', async () => {
        // Claim synchronously, BEFORE the first await: resolveRelease() performs
        // network I/O, so two concurrent calls would otherwise both pass this
        // guard and stream into the same staged exe / .part file at once.
        if (activeDownload) return { ok: false, code: 'BUSY' };
        activeDownload = true;
        try {
            const s0 = getSettings();
            const mirrorPrefix = s0.useGithubMirror ? s0.githubMirrorUrl || '' : '';
            // resolveRelease prefers the signed manifest (assets + urls bound to a
            // signature we verify); on any manifest problem it falls back to the index
            // path while ENFORCE_UPDATE_SIGNATURE is false, or throws when enforced.
            const release = await update.resolveRelease({
                channel: s0.updateChannel || 'stable',
                mirrorPrefix,
                currentVersion: currentVersion()
            });
            const asset = update.pickAsset(release.assets);
            if (!asset) return { ok: false, code: 'NO_ASSET', message: '未找到匹配的更新文件' };
            // Trust anchor for the UNSIGNED fallback (a signed manifest already rebuilt
            // its URL to the canonical github.com path, so this passes trivially there):
            // never download launcher bytes from a host the index can freely redirect to.
            if (!update.isTrustedDownloadUrl(asset.url, mirrorPrefix)) {
                sendLog(`[Update] 拒绝不可信下载地址: ${asset.url}`, 'error');
                return { ok: false, code: 'UNTRUSTED_SOURCE', message: '更新下载地址不在受信主机，已拒绝' };
            }
            // A signed manifest always carries a sha256, so this gate only bites on the
            // unsigned fallback: mirror-sourced index with no embedded checksum is refused.
            if (!release.official && !release.signed && !asset.sha256) {
                sendLog('[Update] 镜像索引缺少校验和，拒绝安装', 'error');
                return {
                    ok: false,
                    code: 'UNVERIFIED_MIRROR',
                    message: '镜像更新缺少 SHA256 校验和，已拒绝（可稍后用官方源重试）'
                };
            }
            const launcherDir = getLauncherDir();
            const stagedExe = path.join(launcherDir, update.STAGING_DIR, asset.name);
            sendLog(`[Update] 下载 ${asset.name}…${release.signed ? '（已验签）' : ''}`, 'system');
            const receipt = await update.downloadAsset({
                url: asset.url,
                mirrorPrefix,
                destPath: stagedExe,
                expectedSha256: asset.sha256 || '',
                expectedSize: asset.size || 0,
                onProgress: (p) => emit({ type: 'download', ...p })
            });
            emit({ type: 'download', percent: 100 });
            lastStaged = stagedExe;
            lastReceipt = {
                path: stagedExe,
                sha256: receipt.sha256 || '',
                verified: Boolean(receipt.verified)
            };
            return { ok: true, stagedExe, receipt, version: release.version };
        } catch (error) {
            lastReceipt = null;
            sendLog(`[Update] 下载失败：${error.message}`, 'error');
            return { ok: false, code: error.code || 'DOWNLOAD_FAILED', message: error.message };
        } finally {
            activeDownload = false;
        }
    });

    // Write a pending marker, then relaunch as the apply-worker and exit. This is
    // only meaningful in a packaged portable build; in dev it no-ops.
    ipcMain.handle('update-install', (event, { stagedExe, version } = {}) => {
        try {
            const { app } = require('electron');
            if (!app.isPackaged) return { ok: false, code: 'DEV_MODE', message: '开发模式下不执行自更新' };
            const launcherDir = getLauncherDir();
            // The staged exe MUST live under the launcher's own staging dir. Without
            // this a compromised renderer could point stagedExe at any .exe on disk and
            // the boot worker would promote it over the launcher (persistent RCE).
            const stagingRoot = path.resolve(launcherDir, update.STAGING_DIR) + path.sep;
            const exe = path.resolve(
                stagedExe || lastStaged || path.join(launcherDir, update.STAGING_DIR, 'update.exe')
            );
            if (!exe.startsWith(stagingRoot)) {
                sendLog(`[Update] 拒绝越界安装包: ${exe}`, 'error');
                return { ok: false, code: 'BAD_STAGED', message: '安装包路径不合法' };
            }
            if (!fs.existsSync(exe)) return { ok: false, code: 'NO_STAGED', message: '尚未下载更新文件' };
            // Record the download-verified digest so the boot worker re-checks the staged
            // file right before promoting it (tamper/AV/corruption in the interval).
            const expectedSha256 =
                lastReceipt && lastReceipt.path === exe && lastReceipt.verified ? lastReceipt.sha256 : '';
            update.writePending(launcherDir, {
                stagedExe: exe,
                version,
                expectedSha256,
                at: new Date().toISOString()
            });
            const self = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
            sendLog('[Update] 应用更新并重启…', 'system');
            const { spawn } = require('child_process');
            const worker = spawn(self, update.buildApplyArgv(exe, process.pid), {
                detached: true,
                stdio: 'ignore'
            });
            worker.unref();
            // Give the worker a moment, then quit so it can take over the EXE handle.
            setTimeout(() => app.quit(), 200);
            return { ok: true };
        } catch (error) {
            return { ok: false, code: error.code || 'INSTALL_FAILED', message: error.message };
        }
    });
};

'use strict';

// Kernel upgrade IPC: in-place upgrade with automatic rollback, zip source sync
// for git-less installs, frontend version list + pin history. Long steps stream
// through sendLog so the console and the background dock follow along.
const fs = require('fs');
const path = require('path');
const upgrade = require('../upgrade-service.cjs');
const pipQueue = require('../pip-queue.cjs');

// In-place upgrade and source sync both rewrite ComfyUI/ and must never overlap.
let kernelBusy = false;

module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const {
        mergeWithSavedSettings,
        getComfyDir,
        describeEnvironment,
        getLauncherDir,
        sendLog,
        getSettings,
        isComfyRunning,
        isEnvBusy,
        isBackupBusy
    } = ctx;

    function kernelGuardFailure(extra = {}) {
        if (kernelBusy) {
            return { ok: false, code: 'BUSY', message: '已有内核升级或源码同步任务进行中', ...extra };
        }
        if (typeof isComfyRunning === 'function' && isComfyRunning()) {
            return {
                ok: false,
                code: 'COMFY_RUNNING',
                message: '请先停止 ComfyUI 再执行内核升级或源码同步',
                ...extra
            };
        }
        if (
            (typeof isEnvBusy === 'function' && isEnvBusy()) ||
            (typeof isBackupBusy === 'function' && isBackupBusy())
        ) {
            return { ok: false, code: 'BUSY', message: '环境安装或备份任务进行中，请稍后再试', ...extra };
        }
        // Extension tasks and the core dependency sync hold the shared pip queue
        // while they write site-packages; an in-place upgrade runs pip too, so it
        // refuses rather than racing them (the extension side refuses a running
        // upgrade through ctx.isKernelBusy).
        if (pipQueue.isBusy()) {
            return { ok: false, code: 'BUSY', message: '插件更新或依赖同步进行中，请稍后再试', ...extra };
        }
        return null;
    }

    function resolve(settings) {
        const effective = mergeWithSavedSettings(settings || {});
        const comfyDir = getComfyDir(effective);
        const info = describeEnvironment(comfyDir, effective);
        return { effective, comfyDir, python: info.python.executable, git: info.git.executable };
    }

    const cancelRef = { cancelled: false };
    ipcMain.handle('kernel-upgrade-cancel', () => {
        cancelRef.cancelled = true;
        return { ok: true };
    });

    ipcMain.handle('kernel-upgrade-inplace', async (event, settings, ref) => {
        let r;
        try {
            r = resolve(settings);
        } catch (error) {
            // resolve() runs git/python detection; a throw here must surface as a
            // structured failure, not an IPC rejection that leaves the UI stuck on
            // "升级中" forever.
            return { ok: false, code: 'RESOLVE_FAILED', message: error.message, rollback: { note: '' } };
        }
        if (!r.git || !fs.existsSync(String(r.git)))
            return { ok: false, code: 'NO_GIT', message: '未找到 Git 可执行文件', rollback: { note: '' } };
        if (!r.python || !fs.existsSync(String(r.python)))
            return { ok: false, code: 'NO_PYTHON', message: '未找到 Python 解释器', rollback: { note: '' } };
        const targetRef = String(ref || '').trim();
        if (!upgrade.isValidRef(targetRef)) {
            return { ok: false, code: 'BAD_REF', message: '版本引用不合法', rollback: { note: '' } };
        }
        const guardFail = kernelGuardFailure({ rollback: { note: '' } });
        if (guardFail) return guardFail;
        // NOTE: no pre-upgrade snapshot here on purpose. An in-place kernel
        // upgrade already carries its own automatic rollback (it returns the old
        // commit + a restore manifest and reverts on failure), and the
        // guard→kernelBusy→upgradeInPlace path must stay synchronous to hold the
        // single-flight contract. Logical snapshots cover the paths that have NO
        // built-in rollback: custom-node updates.
        kernelBusy = true;
        // Reset the shared cancel flag only once we hold the single-flight lock,
        // so one upgrade can never clear a running upgrade's cancel token.
        cancelRef.cancelled = false;
        sendLog(`[Kernel] 就地升级开始：目标 ${targetRef}`, 'system');
        try {
            const result = await upgrade.upgradeInPlace({
                comfyDir: r.comfyDir,
                gitExe: r.git,
                pythonExe: r.python,
                ref: targetRef,
                launcherDir: getLauncherDir(),
                mirror: r.effective.usePypiMirror ? r.effective.pypiMirrorUrl : '',
                onStep: (step) => sendLog(`[Kernel] ${step.message || step.phase}`, 'info'),
                cancelRef
            });
            if (result.ok)
                sendLog(
                    `[Kernel] 升级完成（旧提交 ${(result.oldCommit || '').slice(0, 7)}，快照 ${path.basename(result.manifest)}）`,
                    'system'
                );
            else sendLog(`[Kernel] 升级失败：${result.message}；${result.rollback.note}`, 'error');
            return result;
        } catch (error) {
            sendLog(`[Kernel] 升级异常：${error.message}`, 'error');
            return {
                ok: false,
                code: error.code || 'UPGRADE_FAILED',
                message: error.message,
                rollback: { note: '' }
            };
        } finally {
            kernelBusy = false;
        }
    });

    ipcMain.handle('kernel-sync-source', async (event, settings, ref) => {
        let r;
        try {
            r = resolve(settings);
        } catch (error) {
            return { ok: false, message: error.message, code: error.code || 'RESOLVE_FAILED' };
        }
        const s = getSettings();
        const tag = String(ref || 'master').replace(/^v/, '');
        // The tag is interpolated into the GitHub archive path; restrict it to
        // safe ref characters so it cannot inject path segments or query/fragment.
        if (!/^[0-9A-Za-z._\-]+$/.test(tag)) {
            return { ok: false, code: 'BAD_REF', message: '版本引用不合法' };
        }
        const guardFail = kernelGuardFailure();
        if (guardFail) return guardFail;
        kernelBusy = true;
        try {
            const asset = `refs/${/^\d/.test(tag) ? 'tags/v' + tag : 'heads/' + tag}.zip`;
            const direct = `https://github.com/comfyanonymous/ComfyUI/archive/${asset}`;
            const candidates = [];
            const prefix = s.useGithubMirror ? String(s.githubMirrorUrl || '').replace(/\/$/, '') : '';
            if (prefix) candidates.push(`${prefix}/${direct}`);
            candidates.push(direct);
            sendLog(`[Kernel] 源码包同步：下载 ${ref || 'master'}`, 'system');
            const { raceFetch } = require('../net-fetch.cjs');
            const raced = await raceFetch(candidates, {
                headers: { 'User-Agent': 'WOSAI-Launcher' },
                timeoutMs: 60000
            });
            const zipPath = path.join(getLauncherDir(), '.launcher', `sync-${Date.now()}.zip`);
            fs.mkdirSync(path.dirname(zipPath), { recursive: true });
            const stream = fs.createWriteStream(zipPath);
            // A write error (disk full, AV lock) is emitted asynchronously; with no
            // listener it becomes an uncaught exception that takes down the main
            // process. Capture it and fail the sync instead.
            let streamError = null;
            stream.on('error', (error) => {
                streamError = error;
            });
            try {
                for await (const chunk of raced.response.body) {
                    if (streamError) throw streamError;
                    if (!stream.write(Buffer.from(chunk))) {
                        // Wait for 'error' too: on a disk-full / AV lock the drain
                        // event never arrives, which would hang this IPC forever and
                        // leave kernelBusy stuck true until a restart.
                        await new Promise((resolveDrain) => {
                            stream.once('drain', resolveDrain);
                            stream.once('error', resolveDrain);
                        });
                        if (streamError) throw streamError;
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
                try {
                    fs.rmSync(zipPath, { force: true });
                } catch (_e) {}
                throw error;
            }
            const { extractArchive } = require('../wosai-download.cjs');
            const result = await upgrade.syncSource({
                comfyDir: r.comfyDir,
                zipPath,
                extractArchive: (zip, dir) => extractArchive(zip, dir, null)
            });
            try {
                fs.rmSync(zipPath, { force: true });
            } catch (_e) {}
            sendLog(`[Kernel] 源码同步完成：覆盖 ${result.copied} 个源码文件，受保护目录未触碰`, 'system');
            return { ok: true, ...result };
        } catch (error) {
            sendLog(`[Kernel] 源码同步失败：${error.message}`, 'error');
            return { ok: false, message: error.message, code: error.code || 'SYNC_FAILED' };
        } finally {
            kernelBusy = false;
        }
    });

    ipcMain.handle('frontend-versions', async (event, settings) => {
        try {
            const r = resolve(settings);
            if (!r.python || !fs.existsSync(String(r.python)))
                return { ok: false, code: 'NO_PYTHON', versions: [] };
            const envService = require('../env-service.cjs');
            const mirrorUrl = r.effective.usePypiMirror ? r.effective.pypiMirrorUrl : '';
            const res = await envService.queryVersions({
                pythonExe: r.python,
                name: upgrade.FRONTEND_PKG,
                mirrorUrl
            });
            return res;
        } catch (error) {
            return { ok: false, message: error.message, versions: [] };
        }
    });

    ipcMain.handle('frontend-history', async () => {
        return { ok: true, history: upgrade.readFrontendHistory(getLauncherDir()) };
    });

    // The renderer calls this right after a successful frontend pin so the
    // rollback list is honest (pinning itself reuses the existing pip task).
    ipcMain.handle('frontend-history-push', async (event, version) => {
        const v = String(version || '').trim();
        if (!/^[0-9][0-9A-Za-z.\-]*$/.test(v)) return { ok: false, message: '版本号不合法' };
        return { ok: true, history: upgrade.pushFrontendHistory(getLauncherDir(), v) };
    });
};

// Read by the extension tasks: an upgrade rewrites ComfyUI/ + runs pip, so
// extension work must not start while one is in flight.
module.exports.isBusy = () => kernelBusy;

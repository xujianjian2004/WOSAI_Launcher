'use strict';

/**
 * Environment snapshot IPC: list / create / restore / delete, plus the
 * before-update auto snapshot hook other IPC modules call.
 *
 * Capture is cheap read-only work (git rev-parse + pip freeze) and stays safe
 * while ComfyUI runs. Restore is the mutation: it checks out commits and runs
 * pip, so it holds the same exclusive gates the extension tasks use
 * (ComfyUI stopped, no kernel upgrade, no env task, pip queue acquired) and
 * takes the per-pack restore lock inside env-snapshot.cjs — the start-comfy
 * handler refuses to boot into a half-restored tree while that lock is held.
 */
const fs = require('fs');
const path = require('path');
const environment = require('../environment.cjs');
const customNodes = require('../custom-nodes-service.cjs');
const envService = require('../env-service.cjs');
const repos = require('../custom-nodes-repos.cjs');
const pipQueue = require('../pip-queue.cjs');
const snapshot = require('../env-snapshot.cjs');
const backupService = require('../backup-service.cjs');
const { run, readRemoteUrl } = require('../child-run.cjs');
const { readGitMeta } = require('../git-meta.cjs');

// The in-flight restore (single-flight per launcher; the per-pack lock inside
// env-snapshot covers externally-driven races). `creatingSnapshot` is the
// mirror single-flight for capture so a manual snapshot can never run
// concurrently with itself or with a restore.
let snapshotTask = null;
let creatingSnapshot = false;
let mainCtx = null;

// Snapshot pinning needs FULL commit hashes; custom-nodes list() only returns
// the 7-char display form. Read them straight from the git object store (no
// spawn), scoped to this pack's custom_nodes dir. dirName comes from a real
// readdir of that folder, never from the renderer.
function makeReadFullCommit(comfyRoot) {
    const root = customNodes.nodesDir(comfyRoot);
    return async (dirName) => {
        const meta = await readGitMeta(path.join(root, dirName));
        return meta && meta.fullHash ? meta.fullHash : '';
    };
}

module.exports = function register(ctx) {
    mainCtx = ctx;
    const ipcMain = require('electron').ipcMain;
    const {
        sendLog,
        getSettings,
        getComfyDir,
        isComfyRunning,
        isKernelBusy,
        isEnvBusy,
        isExtensionBusy,
        isBackupBusy
    } = ctx;

    function context(settings) {
        const effective = { ...getSettings(), ...(settings || {}) };
        const comfyRoot = getComfyDir(effective);
        return {
            comfyRoot,
            settings: effective,
            gitExe: environment.resolveGit(comfyRoot, effective, fs, process.env).executable,
            pythonExe: environment.resolvePython(comfyRoot, effective, fs).executable
        };
    }

    function sendProgress(event, payload) {
        if (!event || !event.sender || event.sender.isDestroyed()) return;
        event.sender.send('snapshot-task', payload);
    }

    function failResult(error) {
        return { ok: false, code: error.code || 'FAILED', message: error.message };
    }

    ipcMain.handle('snapshot-list', async (event, settings) => {
        try {
            const c = context(settings);
            if (!c.comfyRoot) return { ok: false, code: 'NO_COMFY_DIR', entries: [] };
            const { dir, entries } = snapshot.listSnapshotFiles(c.comfyRoot);
            return {
                ok: true,
                dir,
                restoring: snapshot.isRestoring(c.comfyRoot),
                entries: entries.map((entry) => snapshot.summarize(entry.file, entry.snapshot, entry.error))
            };
        } catch (error) {
            return failResult(error);
        }
    });

    ipcMain.handle('snapshot-create', async (event, settings, payload) => {
        if (creatingSnapshot) return { ok: false, code: 'BUSY', message: '已有快照正在创建中' };
        let claimed = false;
        try {
            const c = context(settings);
            if (!c.comfyRoot) return { ok: false, code: 'NO_COMFY_DIR' };
            // A checkpoint must never capture a half-mutated tree: refuse while
            // a restore or an extension task is rewriting commits / packages.
            if (snapshot.isRestoring(c.comfyRoot))
                return {
                    ok: false,
                    code: 'RESTORING',
                    message: '环境快照正在恢复中，请等待恢复完成后再创建快照'
                };
            if (isExtensionBusy && isExtensionBusy())
                return { ok: false, code: 'BUSY', message: '插件安装/更新进行中，请稍后再快照' };
            if ((isKernelBusy && isKernelBusy()) || (isEnvBusy && isEnvBusy()))
                return { ok: false, code: 'BUSY', message: '其他维护任务进行中，请稍后再快照' };
            creatingSnapshot = true;
            claimed = true;
            const listed = await customNodes.list({ comfyRoot: c.comfyRoot, gitExe: c.gitExe });
            const { snapshot: built, written } = await snapshot.capture({
                comfyRoot: c.comfyRoot,
                gitExe: c.gitExe,
                pythonExe: c.pythonExe,
                envService,
                run,
                items: listed.items || [],
                readFullCommit: makeReadFullCommit(c.comfyRoot),
                note: String((payload && payload.note) || ''),
                source: 'manual',
                onLog: (line) => sendLog(line, 'info')
            });
            sendLog(
                `[Snapshot] 已创建快照 ${written.file}（${built.nodes.length} 个节点 / ${built.packages.length} 个包）`,
                'system'
            );
            return { ok: true, file: written.file, snapshot: built };
        } catch (error) {
            sendLog(`[Snapshot] 快照创建失败：${error.message}`, 'error');
            return failResult(error);
        } finally {
            if (claimed) creatingSnapshot = false;
        }
    });

    ipcMain.handle('snapshot-restore', async (event, settings, payload) => {
        const file = String((payload && payload.file) || '');
        if (snapshotTask || creatingSnapshot)
            return { ok: false, code: 'BUSY', message: '已有快照任务在进行中，请稍后再试' };
        if (typeof isComfyRunning === 'function' && isComfyRunning())
            return {
                ok: false,
                code: 'COMFY_RUNNING',
                message: '恢复快照前请先停止 ComfyUI（工作树与依赖都要改写）。'
            };
        if (isKernelBusy && isKernelBusy())
            return { ok: false, code: 'BUSY', message: '内核升级进行中，请稍后再试' };
        if (isEnvBusy && isEnvBusy())
            return { ok: false, code: 'BUSY', message: '环境任务进行中，请稍后再试' };
        if (isExtensionBusy && isExtensionBusy())
            return { ok: false, code: 'BUSY', message: '插件安装/更新进行中，请稍后再试' };
        if (isBackupBusy && isBackupBusy())
            return { ok: false, code: 'BUSY', message: '备份任务进行中，请稍后再试' };
        let c;
        try {
            c = context(settings);
        } catch (error) {
            return failResult(error);
        }
        if (!c.comfyRoot || !snapshot.isSnapshotFileName(file))
            return { ok: false, code: 'INVALID_FILE', message: '快照文件名无效' };
        if (!c.gitExe) return { ok: false, code: 'MISSING_GIT', message: '找不到 Git' };
        if (!c.pythonExe) return { ok: false, code: 'MISSING_PYTHON', message: '找不到 Python 环境' };
        let loaded;
        try {
            loaded = snapshot.parseSnapshot(
                fs.readFileSync(path.join(snapshot.snapshotDir(c.comfyRoot), file), 'utf8')
            );
        } catch (error) {
            return { ok: false, code: 'SNAPSHOT_INVALID', message: error.message };
        }
        // The per-pack lock throws when another restore owns this root.
        let releaseLock;
        try {
            releaseLock = snapshot.markRestoring(c.comfyRoot);
        } catch (error) {
            return failResult(error);
        }
        snapshotTask = { comfyRoot: c.comfyRoot };
        sendProgress(event, { type: 'restore-start', file });
        const onLog = (line) => sendLog(line, 'info');
        let releasePip = null;
        let reqTmp = '';
        let safetyPath = '';
        try {
            releasePip = await pipQueue.acquire('snapshot-restore');

            // Safety net (restoreSafetyBackup, default on): a snapshot restores
            // "state" (commits + pinned packages), but if the user picked the
            // wrong snapshot the venv itself has already been rewritten. So take
            // a full file-level robocopy copy of the CURRENT env first, same
            // `<envRoot>.bak-<stamp>` convention as the backup page. Any failure
            // here ABORTS the restore before a single mutation — the environment
            // is untouched and the user can retry with more disk space or opt out.
            if (c.settings.restoreSafetyBackup !== false) {
                const envRoot = backupService.resolveEnvRoot(c.pythonExe);
                if (!envRoot || !fs.existsSync(envRoot))
                    throw Object.assign(new Error('未识别到 Python 环境目录，无法整份兜底备份'), {
                        code: 'SAFETY_BACKUP_NO_ENV'
                    });
                // A sibling `<envRoot>.bak-…` target can never be inside its own
                // source, so no PATH_OVERLAP-style check is needed here. The copy
                // may sit inside comfyRoot (desktop .venv) — that is disjoint from
                // the git worktrees the restore rewrites.
                sendProgress(event, {
                    type: 'restore-progress',
                    file,
                    phase: 'backup',
                    label: 'scan',
                    percent: 0
                });
                const total = await backupService.dirStats(envRoot);
                const free = await backupService.freeSpace(path.dirname(envRoot));
                // The copy lands next to the source → same volume. Require the
                // full size plus a 1 GB margin; free=0 means statfs failed, in
                // which case let robocopy discover the problem instead of blocking.
                if (free && free < total.bytes + 1073741824)
                    throw Object.assign(
                        new Error(
                            `磁盘剩余空间不足（需约 ${Math.ceil((total.bytes + 1073741824) / 1073741824)} GB，剩余 ${Math.floor(free / 1073741824)} GB），恢复已取消`
                        ),
                        { code: 'SAFETY_BACKUP_NO_SPACE' }
                    );
                const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
                safetyPath = `${envRoot}.bak-${stamp}`;
                const guard = await backupService.runRobocopy({
                    source: envRoot,
                    target: safetyPath,
                    totalFiles: total.files,
                    onFile: (copied) =>
                        sendProgress(event, {
                            type: 'restore-progress',
                            file,
                            phase: 'backup',
                            label: 'copy',
                            percent: total.files ? Math.min(99, Math.round((copied / total.files) * 100)) : 0
                        }),
                    onLine: (line) => {
                        if (/ERROR/i.test(line)) onLog(`[Backup] ${line}`);
                    }
                });
                if (guard.code < 0 || guard.code >= 8) {
                    // robocopy exit >=8 is a real failure. Keep whatever partial
                    // copy exists (better than nothing) and report its location.
                    throw Object.assign(
                        new Error(
                            `兜底备份失败（robocopy exit ${guard.code}），恢复已取消。残留副本：${safetyPath}`
                        ),
                        { code: 'SAFETY_BACKUP_FAILED' }
                    );
                }
                sendLog(`[Snapshot] 兜底备份完成（${guard.copied} 个文件）：${safetyPath}`, 'system');
            }

            const listed = await customNodes.list({ comfyRoot: c.comfyRoot, gitExe: c.gitExe });
            const coreState = await snapshot.readCoreState(run, c.gitExe, path.join(c.comfyRoot, 'ComfyUI'));
            const plan = snapshot.buildRestorePlan(loaded, {
                coreCommit: coreState.commit,
                nodes: listed.items || []
            });

            // Make the pinned commit reachable, then the caller checks it out.
            // Order of work, cheapest & safest first:
            //   1. commit already present locally → nothing to fetch (common for a
            //      recent rollback; also the only correct path for a NON-shallow
            //      core, where a --depth fetch would graft/truncate history).
            //   2. repo IS shallow (custom nodes are cloned --depth 1) → fetch that
            //      exact SHA shallow, else deepen the default branch.
            //   3. otherwise a plain fetch of the candidate ref.
            // Mirrors use the same candidate chain the update flow uses; origin
            // stays canonical in .git/config.
            const hasCommit = async (repoDir, commit) => {
                try {
                    await run(c.gitExe, ['-C', repoDir, 'cat-file', '-e', `${commit}^{commit}`], {
                        timeoutMs: 15000
                    });
                    return true;
                } catch (_error) {
                    return false;
                }
            };
            const isShallow = async (repoDir) => {
                try {
                    const out = await run(c.gitExe, ['-C', repoDir, 'rev-parse', '--is-shallow-repository'], {
                        timeoutMs: 15000
                    });
                    return out.trim() === 'true';
                } catch (_error) {
                    return false;
                }
            };
            const fetchCommit = async (repoDir, url, commit) => {
                if (!commit) return;
                if (await hasCommit(repoDir, commit)) return;
                const candidates = [
                    ...new Set([url || 'origin', 'origin', ...repos.cloneCandidates(url || '', c.settings)])
                ];
                const shallow = await isShallow(repoDir);
                let lastError = null;
                for (const candidate of candidates) {
                    if (!candidate) continue;
                    if (shallow) {
                        // Direct SHA fetch works on GitHub (allowAnySHA1InWant); many
                        // mirrors reject it, so fall through to a deepen fetch.
                        try {
                            await run(
                                c.gitExe,
                                ['-C', repoDir, 'fetch', '--no-tags', '--depth', '1', candidate, commit],
                                {
                                    timeoutMs: 300000
                                }
                            );
                            return;
                        } catch (error) {
                            lastError = error;
                        }
                        try {
                            await run(
                                c.gitExe,
                                ['-C', repoDir, 'fetch', '--no-tags', '--depth', '250', candidate],
                                {
                                    timeoutMs: 600000
                                }
                            );
                            if (await hasCommit(repoDir, commit)) return;
                        } catch (error) {
                            lastError = error;
                        }
                    } else {
                        try {
                            await run(c.gitExe, ['-C', repoDir, 'fetch', '--no-tags', candidate], {
                                timeoutMs: 600000
                            });
                            return;
                        } catch (error) {
                            lastError = error;
                        }
                    }
                }
                throw lastError || new Error('fetch failed');
            };

            const report = await snapshot.restore({
                comfyRoot: c.comfyRoot,
                snapshot: loaded,
                plan,
                checkoutCore: async (commit) => {
                    const coreDir = path.join(c.comfyRoot, 'ComfyUI');
                    // Pass the real origin so the mirror/accelerator candidate chain
                    // applies to the kernel too, not just custom nodes.
                    await fetchCommit(coreDir, readRemoteUrl(coreDir), commit);
                    await run(c.gitExe, ['-C', coreDir, 'checkout', commit, '--quiet'], {
                        timeoutMs: 120000
                    });
                },
                fetchAndCheckoutNode: async (action) => {
                    const dir = path.join(customNodes.nodesDir(c.comfyRoot), action.dirName);
                    await fetchCommit(dir, action.url, action.commit);
                    await run(c.gitExe, ['-C', dir, 'checkout', action.commit, '--quiet'], {
                        timeoutMs: 120000
                    });
                },
                renameNode: async (action) => {
                    customNodes.setEnabled({
                        comfyRoot: c.comfyRoot,
                        dirName: action.dirName,
                        enabled: action.targetEnabled
                    });
                },
                installPackages: async (snap) => {
                    reqTmp = path.join(
                        snapshot.snapshotDir(c.comfyRoot),
                        `packages-${Date.now().toString(16)}.tmp.txt`
                    );
                    fs.writeFileSync(reqTmp, snap.packages.join('\n') + '\n', 'utf8');
                    const mirror = c.settings.usePypiMirror ? c.settings.pypiMirrorUrl || '' : '';
                    const result = await envService.runStreaming(
                        c.pythonExe,
                        envService.pipArgs('install', ['-r', reqTmp], mirror),
                        { timeoutMs: 1800000, onLine: () => {} }
                    );
                    if (result.code !== 0)
                        throw new Error(
                            `pip install 退出码 ${result.code}：${(result.output || '').slice(-300)}`
                        );
                },
                onProgress: (progress) =>
                    sendProgress(event, { type: 'restore-progress', file, phase: 'restore', ...progress }),
                onLog
            });
            customNodes.invalidateList();
            customNodes.forgetUpdates();
            if (safetyPath) report.safetyPath = safetyPath;
            sendLog(
                `[Snapshot] 恢复完成：内核 ${report.core}，节点 ${report.nodes.filter((n) => n.checkout === 'restored' || n.toggle === 'restored').length} 项变更，缺失 ${report.missing.length}`,
                'system'
            );
            sendProgress(event, { type: 'restore-done', file, report });
            return { ok: true, report };
        } catch (error) {
            if (safetyPath) error.message = `${error.message}｜兜底副本：${safetyPath}`;
            sendProgress(event, { type: 'restore-error', file, message: error.message, safetyPath });
            sendLog(`[Snapshot] 恢复失败：${error.message}`, 'error');
            return failResult(error);
        } finally {
            if (releasePip) releasePip();
            if (reqTmp) {
                try {
                    fs.rmSync(reqTmp, { force: true });
                } catch (_error) {
                    /* temp cleanup is best effort */
                }
            }
            releaseLock();
            snapshotTask = null;
        }
    });

    ipcMain.handle('snapshot-delete', async (event, settings, payload) => {
        try {
            const c = context(settings);
            const file = String((payload && payload.file) || '');
            if (!c.comfyRoot || !snapshot.isSnapshotFileName(file))
                return { ok: false, code: 'INVALID_FILE', message: '快照文件名无效' };
            const target = path.join(snapshot.snapshotDir(c.comfyRoot), file);
            if (!fs.existsSync(target)) return { ok: false, code: 'NOT_FOUND', message: '快照不存在' };
            // Same policy as workflow/custom-node deletes: straight to the Recycle Bin.
            await require('electron').shell.trashItem(target);
            sendLog(`[Snapshot] 已删除快照 ${file}`, 'system');
            return { ok: true };
        } catch (error) {
            return failResult(error);
        }
    });
};

module.exports.isRunning = () => Boolean(snapshotTask || creatingSnapshot);

/**
 * Before-update checkpoint, called by the extension update flows and the kernel
 * upgrade. Best-effort by contract: it must NEVER block or fail the update —
 * a snapshot miss is a warning line, the user's update proceeds either way.
 * Skips writing when the newest snapshot already matches the live state
 * (update-all runs this once, but repeated single-node updates within minutes
 * would otherwise bury the list in identical checkpoints).
 */
module.exports.autoBeforeUpdate = async function autoBeforeUpdate(settingsOverride) {
    if (!mainCtx) return '';
    const { sendLog, getSettings, getComfyDir, isKernelBusy, isEnvBusy } = mainCtx;
    try {
        const effective = { ...getSettings(), ...(settingsOverride || {}) };
        if (effective.snapshotBeforeUpdate === false) return '';
        if (isKernelBusy && isKernelBusy()) return '';
        if (isEnvBusy && isEnvBusy()) return '';
        const comfyRoot = getComfyDir(effective);
        if (!comfyRoot || snapshot.isRestoring(comfyRoot)) return '';
        const gitExe = environment.resolveGit(comfyRoot, effective, fs, process.env).executable;
        if (!gitExe) return '';
        const pythonExe = environment.resolvePython(comfyRoot, effective, fs).executable;
        const listed = await customNodes.list({ comfyRoot, gitExe });
        const { snapshot: built, written } = await snapshot.capture({
            comfyRoot,
            gitExe,
            pythonExe,
            envService,
            run,
            items: listed.items || [],
            readFullCommit: makeReadFullCommit(comfyRoot),
            note: '',
            source: 'before-update',
            onLog: () => {}
        });
        // Dedupe: repeated single-node updates within minutes would otherwise
        // bury the list in identical checkpoints. Compare the state fingerprint
        // (everything but timestamp/note/source) against the newest other file.
        const fingerprint = (s) =>
            JSON.stringify([
                s.core,
                [...s.nodes].sort((a, b) => a.name.localeCompare(b.name)),
                [...s.packages].sort()
            ]);
        const prior = snapshot
            .listSnapshotFiles(comfyRoot)
            .entries.find((entry) => entry.snapshot && entry.file !== written.file);
        if (prior && fingerprint(prior.snapshot) === fingerprint(built)) {
            try {
                fs.rmSync(written.target, { force: true });
            } catch (_error) {
                /* the duplicate is harmless if cleanup fails */
            }
            return '';
        }
        sendLog('[Snapshot] 已创建更新前快照', 'system');
        return built;
    } catch (error) {
        console.warn('[Snapshot] auto before-update snapshot failed:', error);
        try {
            sendLog(`[Snapshot] 更新前自动快照失败（不影响更新）：${error.message}`, 'info');
        } catch (_error) {
            /* logging must not break the update either */
        }
        return '';
    }
};

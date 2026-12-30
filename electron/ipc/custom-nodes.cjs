'use strict';

// WOSAI-ComfyUI installation and custom node management
const environment = require('../environment.cjs');
const customNodes = require('../custom-nodes-service.cjs');
const pipQueue = require('../pip-queue.cjs');
const snapshotIpc = require('./snapshot.cjs');

// Extension state outlives a single IPC call, so it lives at module scope.
let extensionBusy = false;
let extensionInstallProgress = null;

module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const { sendLog, getSettings, getComfyDir, wosaiService, isComfyRunning, isKernelBusy, isExtensionBusy } =
        ctx;

    ipcMain.handle('get-wosai-status', () => wosaiService.getStatus());

    ipcMain.handle('update-wosai', async () => {
        const result = await wosaiService.update();
        // The WOSAI node lives in custom_nodes; its install changes the listing.
        customNodes.invalidateList();
        return result;
    });

    ipcMain.handle('open-wosai-directory', async () => {
        try {
            const message = await require('electron').shell.openPath(await wosaiService.directoryToOpen());
            return { success: !message, message };
        } catch (error) {
            return { success: false, message: error.message };
        }
    });

    function customNodeContext(settings) {
        const fs = require('fs');
        const effective = { ...getSettings(), ...(settings || {}) };
        const comfyRoot = getComfyDir(effective);
        return {
            comfyRoot,
            settings: effective,
            gitExe: environment.resolveGit(comfyRoot, effective, fs, process.env).executable,
            pythonExe: environment.resolvePython(comfyRoot, effective, fs).executable
        };
    }

    // Every extension task below can end in `pip install -r requirements.txt`.
    // While ComfyUI runs, its interpreter holds loaded .pyd/.dll files open, so
    // pip fails halfway through (WinError 5) *after* already uninstalling what
    // it replaced — leaving the shared venv half-mutated. Refuse up front; the
    // DEPENDENCY_LOCKED mapping in the service stays as the second line of
    // defence for lockers we cannot see (externally started ComfyUI).
    function guardComfyRunning() {
        if (typeof isComfyRunning === 'function' && isComfyRunning()) {
            sendLog(
                '[Extensions] Blocked while ComfyUI is running (dependency install would hit locked files). Stop ComfyUI first.',
                'error'
            );
            return {
                ok: false,
                code: 'COMFY_RUNNING',
                message: 'Stop ComfyUI before updating or installing extensions.'
            };
        }
        return null;
    }

    async function runExtensionTask(task) {
        if (extensionBusy) {
            return { ok: false, code: 'BUSY', message: 'Another extension task is still running' };
        }
        // A package apply runs plugin install/update through the same service
        // without owning this module's flag; the shared context flag covers it.
        if (typeof isExtensionBusy === 'function' && isExtensionBusy()) {
            return { ok: false, code: 'BUSY', message: '整合包任务进行中，请稍后再试' };
        }
        // A kernel upgrade rewrites ComfyUI/ and its requirements with its own
        // pip; it refuses while the queue is held, so refuse the other way too.
        if (typeof isKernelBusy === 'function' && isKernelBusy()) {
            return { ok: false, code: 'BUSY', message: '内核升级进行中，请稍后再试' };
        }
        extensionBusy = true;
        let releasePip = null;
        try {
            // Queue behind a core dependency sync (version switch) instead of
            // racing it: two pips writing one site-packages half-mutate the venv.
            if (pipQueue.isBusy()) {
                sendLog('[Extensions] 依赖环境正被其他任务占用，排队等待…', 'info');
            }
            releasePip = await pipQueue.acquire('extension-task');
            return await task();
        } catch (error) {
            console.error('[Extensions]', error);
            sendLog(`[Extensions] ${error.message}`, 'error');
            return { ok: false, code: error.code || 'FAILED', message: error.message };
        } finally {
            if (releasePip) releasePip();
            extensionBusy = false;
            // Any task that can change custom_nodes invalidates the list cache so the
            // next read reflects the install/update/checkout immediately.
            customNodes.invalidateList();
        }
    }

    ipcMain.handle('custom-nodes-list', async (event, settings) => {
        try {
            const ctx = customNodeContext(settings);
            return await customNodes.list({ comfyRoot: ctx.comfyRoot, gitExe: ctx.gitExe });
        } catch (error) {
            console.error('[Extensions] list failed:', error);
            return { ok: false, code: error.code || 'FAILED', message: error.message, items: [] };
        }
    });

    ipcMain.handle('custom-node-set-enabled', async (event, settings, dirName, enabled) => {
        try {
            if (typeof isExtensionBusy === 'function' && isExtensionBusy())
                return { ok: false, code: 'BUSY', message: '其他插件任务进行中，请稍后再试' };
            const ctx = customNodeContext(settings);
            // Rename races a snapshot restore's checkout/rename on the same folder.
            // The pip-holding tasks serialize via pipQueue; this one does not, so
            // consult the per-pack restoring lock directly.
            require('../env-snapshot.cjs').assertIdle(ctx.comfyRoot);
            const result = customNodes.setEnabled({ comfyRoot: ctx.comfyRoot, dirName, enabled });
            customNodes.invalidateList();
            sendLog(`[Extensions] ${enabled ? 'Enabled' : 'Disabled'}: ${dirName}`, 'system');
            return result;
        } catch (error) {
            sendLog(`[Extensions] ${error.message}`, 'error');
            return { ok: false, code: error.code || 'FAILED', message: error.message };
        }
    });

    ipcMain.handle('custom-node-uninstall', async (event, settings, dirName) => {
        try {
            if (typeof isExtensionBusy === 'function' && isExtensionBusy())
                return { ok: false, code: 'BUSY', message: '其他插件任务进行中，请稍后再试' };
            const ctx = customNodeContext(settings);
            // Same as set-enabled: a trash move can race a restore's rename.
            require('../env-snapshot.cjs').assertIdle(ctx.comfyRoot);
            const result = customNodes.uninstall({ comfyRoot: ctx.comfyRoot, dirName });
            customNodes.invalidateList();
            sendLog(`[Extensions] Moved to trash: ${dirName} -> ${result.trashPath}`, 'system');
            return result;
        } catch (error) {
            sendLog(`[Extensions] ${error.message}`, 'error');
            return { ok: false, code: error.code || 'FAILED', message: error.message };
        }
    });

    ipcMain.handle('custom-node-install-status', () => ({
        ok: true,
        busy: extensionBusy,
        progress: extensionInstallProgress
    }));

    ipcMain.handle('custom-node-install', (event, settings, url) =>
        runExtensionTask(async () => {
            const blocked = guardComfyRunning();
            if (blocked) return blocked;
            const ctx = customNodeContext(settings);
            sendLog(`[Extensions] Installing ${url}`, 'system');
            const report = (progress) => {
                const payload = { url, ...progress };
                extensionInstallProgress = payload;
                try {
                    if (event && event.sender && !event.sender.isDestroyed()) {
                        event.sender.send('extension-install-progress', payload);
                    }
                } catch (_error) {
                    /* window closed mid-install */
                }
            };
            let result;
            try {
                result = await customNodes.install({
                    comfyRoot: ctx.comfyRoot,
                    gitExe: ctx.gitExe,
                    pythonExe: ctx.pythonExe,
                    settings: ctx.settings,
                    url,
                    onLog: (line) => sendLog(`[Extensions] ${line}`, 'info'),
                    onProgress: report
                });
            } catch (error) {
                // Without a terminal event the background dock would keep showing
                // this install as running forever after a failed clone/pip step.
                report({
                    stage: 'failed',
                    percent: extensionInstallProgress?.percent ?? 0,
                    message: error && error.message ? error.message : String(error)
                });
                throw error;
            } finally {
                extensionInstallProgress = null;
            }
            sendLog(
                `[Extensions] Installed ${result.name}${result.dependenciesInstalled ? ' (dependencies installed)' : ''}`,
                'system'
            );
            return result;
        })
    );

    function sendUpdateProgress(event, payload) {
        try {
            if (event && event.sender && !event.sender.isDestroyed()) {
                event.sender.send('extension-update-progress', payload);
            }
        } catch (_error) {
            /* window closed mid-update */
        }
    }

    ipcMain.handle('custom-node-update', (event, settings, dirName) =>
        runExtensionTask(async () => {
            const blocked = guardComfyRunning();
            if (blocked) return blocked;
            const ctx = customNodeContext(settings);
            const taskId = `single:${dirName}:${Date.now()}`;
            let lastPercent = 5;
            const report = (stage, percent, extra = {}) => {
                lastPercent = Math.max(0, Math.min(100, Math.round(percent)));
                sendUpdateProgress(event, {
                    taskId,
                    mode: 'single',
                    dirName,
                    stage,
                    percent: lastPercent,
                    ...extra
                });
            };
            report('prepare', 5);
            try {
                // Checkpoint before mutating: a logical snapshot of commits + pip set
                // (env-snapshot), taken automatically unless the user opted out.
                await snapshotIpc.autoBeforeUpdate(ctx.settings);
                report('prepare', 14);
                sendLog(`[Extensions] Updating ${dirName}`, 'system');
                const result = await customNodes.update({
                    comfyRoot: ctx.comfyRoot,
                    gitExe: ctx.gitExe,
                    pythonExe: ctx.pythonExe,
                    settings: ctx.settings,
                    dirName,
                    onLog: (line) => sendLog(`[Extensions] ${line}`, 'info'),
                    onProgress: (progress) => {
                        if (progress.stage !== 'done') report(progress.stage, progress.percent);
                    }
                });
                // Seed the update cache so the list refresh right after this
                // doesn't wait on ls-remote to turn the row "latest".
                customNodes.markUpdated({ comfyRoot: ctx.comfyRoot, dirName, hash: result.hash });
                sendLog(
                    `[Extensions] ${dirName} ${result.changed ? `updated to ${result.hash}` : 'is already up to date'}`,
                    'system'
                );
                report('done', 100, { ok: true });
                return result;
            } catch (error) {
                report('failed', lastPercent, {
                    ok: false,
                    message: error && error.message ? error.message : String(error)
                });
                throw error;
            }
        })
    );

    ipcMain.handle('custom-node-updates', async (event, settings, items) => {
        try {
            const ctx = customNodeContext(settings);
            return await customNodes.checkUpdates({
                comfyRoot: ctx.comfyRoot,
                gitExe: ctx.gitExe,
                items: Array.isArray(items) ? items : [],
                settings: ctx.settings
            });
        } catch (error) {
            return { ok: false, code: error.code || 'FAILED', message: error.message, updates: {} };
        }
    });

    ipcMain.handle('custom-node-update-all', (event, settings, dirNames) =>
        runExtensionTask(async () => {
            const blocked = guardComfyRunning();
            if (blocked) return blocked;
            const ctx = customNodeContext(settings);
            const targets = (Array.isArray(dirNames) ? dirNames : []).filter(
                (name) => typeof name === 'string' && name
            );
            const taskId = `batch:${Date.now()}`;
            const total = targets.length;
            let lastPercent = 2;
            const report = (payload) => {
                lastPercent = Math.max(0, Math.min(100, Math.round(payload.percent)));
                sendUpdateProgress(event, {
                    taskId,
                    mode: 'batch',
                    percent: lastPercent,
                    ...payload
                });
            };
            report({
                stage: 'prepare',
                percent: 2,
                dirName: targets[0] || '',
                index: total ? 1 : 0,
                total
            });
            try {
                // One checkpoint for the whole batch (fingerprint dedup makes per-node
                // calls pointless; a single snapshot already captures the pre-batch state).
                if (targets.length) await snapshotIpc.autoBeforeUpdate(ctx.settings);
                report({
                    stage: 'prepare',
                    percent: 5,
                    dirName: targets[0] || '',
                    index: total ? 1 : 0,
                    total
                });
                const updated = [];
                const failed = [];

                for (let i = 0; i < total; i += 1) {
                    const dirName = targets[i];
                    const index = i + 1;
                    const overall = (part) => Math.min(99, Math.round(((i + part / 100) / total) * 100));
                    sendLog(`[Extensions] Updating ${dirName} (${index}/${total})`, 'system');
                    try {
                        const result = await customNodes.update({
                            comfyRoot: ctx.comfyRoot,
                            gitExe: ctx.gitExe,
                            pythonExe: ctx.pythonExe,
                            settings: ctx.settings,
                            dirName,
                            onLog: (line) => sendLog(`[Extensions] ${line}`, 'info'),
                            onProgress: (progress) => {
                                if (progress.stage === 'done') return;
                                report({
                                    stage: progress.stage,
                                    percent: overall(progress.percent),
                                    dirName,
                                    index,
                                    total
                                });
                            }
                        });
                        if (result.changed) updated.push(dirName);
                        customNodes.markUpdated({
                            comfyRoot: ctx.comfyRoot,
                            dirName,
                            hash: result.hash
                        });
                    } catch (error) {
                        console.error('[Extensions] update failed:', dirName, error);
                        sendLog(`[Extensions] ${dirName}: ${error.message}`, 'error');
                        failed.push({ dirName, code: error.code || 'FAILED', message: error.message });
                    }
                }

                // Each successful node was seeded via markUpdated; clearing the whole
                // cache here used to force every plugin through a slow network
                // re-check right after a bulk update.
                sendLog(
                    `[Extensions] Bulk update finished: ${updated.length} updated, ${failed.length} failed`,
                    'system'
                );
                report({
                    stage: failed.length ? 'failed' : 'done',
                    percent: 100,
                    dirName: '',
                    index: total,
                    total,
                    ok: failed.length === 0,
                    message: failed.length ? `${failed.length}/${total} failed` : undefined
                });
                return { ok: true, updated, failed };
            } catch (error) {
                report({
                    stage: 'failed',
                    percent: lastPercent,
                    dirName: '',
                    index: 0,
                    total,
                    ok: false,
                    message: error && error.message ? error.message : String(error)
                });
                throw error;
            }
        })
    );

    ipcMain.handle('custom-node-refs', async (event, settings, dirName) => {
        try {
            const ctx = customNodeContext(settings);
            return await customNodes.refs({ comfyRoot: ctx.comfyRoot, gitExe: ctx.gitExe, dirName });
        } catch (error) {
            return { ok: false, code: error.code || 'FAILED', message: error.message, tags: [] };
        }
    });

    ipcMain.handle('custom-node-checkout', (event, settings, dirName, targetRef) =>
        runExtensionTask(async () => {
            const blocked = guardComfyRunning();
            if (blocked) return blocked;
            const ctx = customNodeContext(settings);
            sendLog(`[Extensions] Checking out ${targetRef} in ${dirName}`, 'system');
            const result = await customNodes.checkout({
                comfyRoot: ctx.comfyRoot,
                gitExe: ctx.gitExe,
                pythonExe: ctx.pythonExe,
                settings: ctx.settings,
                dirName,
                ref: targetRef,
                onLog: (line) => sendLog(`[Extensions] ${line}`, 'info')
            });
            return result;
        })
    );

    ipcMain.handle('custom-nodes-registry', async (event, query, page) => {
        try {
            return await customNodes.searchRegistry({ query, page });
        } catch (error) {
            // Offline fallback (Astral-style built-in offline list): a curated
            // catalog beats an error wall when the registry is unreachable.
            const offline = require('../offline-catalog.cjs').search(query);
            if (offline.length) {
                return {
                    ok: true,
                    total: offline.length,
                    totalPages: 1,
                    page: 1,
                    items: offline,
                    offline: true
                };
            }
            return { ok: false, code: error.code || 'FAILED', message: error.message, items: [] };
        }
    });
};

// Read-only busy flag so the snapshot restore can refuse to start mid-extension-task
// (kernel-upgrade / env / backup already expose the same shape).
module.exports.isBusy = () => extensionBusy;

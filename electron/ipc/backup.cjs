'use strict';

// Environment backup, restore, migration and backup history
const path = require('path');
const backupService = require('../backup-service.cjs');

// The running backup job is shared by run, cancel and progress reporting.
let backupTask = null;

module.exports = function register(ctx) {
    const ipcMain = require('electron').ipcMain;
    const { sendLog, resolvePythonForSettings, getLauncherDir, isEnvBusy } = ctx;

    function sendBackupEvent(event, payload) {
        if (!event || !event.sender || event.sender.isDestroyed()) return;
        event.sender.send('backup-task', payload);
    }

    function backupContext(settings) {
        const { pythonExe, pythonReady } = resolvePythonForSettings(settings);
        const envRoot = pythonReady ? backupService.resolveEnvRoot(pythonExe) : '';
        return {
            envRoot,
            envName: envRoot ? path.basename(envRoot) : '',
            pythonReady
        };
    }

    function isInside(child, parent) {
        const relative = path.relative(path.resolve(parent), path.resolve(child));
        return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
    }

    ipcMain.handle('backup-precheck', async (event, settings, payload) => {
        if (backupTask) return { ok: false, code: 'BUSY' };
        const fs = require('fs');
        const { envRoot, envName } = backupContext(settings);
        if (!envRoot || !fs.existsSync(envRoot)) return { ok: false, code: 'MISSING_ENV' };

        sendBackupEvent(event, { type: 'scan-start' });
        const stats = await backupService.dirStats(envRoot, {
            onTick: (progress) =>
                sendBackupEvent(event, { type: 'scan', files: progress.files, bytes: progress.bytes })
        });
        const target = String((payload && payload.target) || '');
        const free = target ? await backupService.freeSpace(target) : 0;
        sendBackupEvent(event, { type: 'scan-done', files: stats.files, bytes: stats.bytes });
        return { ok: true, envRoot, envName, bytes: stats.bytes, files: stats.files, free };
    });

    ipcMain.handle('backup-run', async (event, settings, payload) => {
        if (backupTask || isEnvBusy()) return { ok: false, code: 'BUSY' };
        const fs = require('fs');
        // A snapshot restore rewrites this same environment (and runs its own
        // safety robocopy); two robocopy passes over one env corrupt both.
        try {
            const snapshotSvc = require('../env-snapshot.cjs');
            const comfyRoot =
                ctx.getComfyDir && ctx.getComfyDir({ ...ctx.getSettings(), ...(settings || {}) });
            if (comfyRoot) snapshotSvc.assertIdle(comfyRoot);
        } catch (error) {
            return { ok: false, code: 'RESTORING', message: error.message };
        }
        const mode = String((payload && payload.mode) || 'backup');
        const target = String((payload && payload.target) || '').trim();
        const safetyBackup = Boolean(payload && payload.safetyBackup);
        const { envRoot } = backupContext(settings);
        if (!envRoot || !fs.existsSync(envRoot)) return { ok: false, code: 'MISSING_ENV' };
        if (!target) return { ok: false, code: 'MISSING_TARGET' };

        // Source and destination of a copy must not contain (or equal) each other.
        // isInside() intentionally rejects equality, so compare resolved paths too:
        // restoring an env onto itself would otherwise copy the tree into itself.
        if (
            path.resolve(target) === path.resolve(envRoot) ||
            isInside(target, envRoot) ||
            isInside(envRoot, target)
        )
            return { ok: false, code: 'PATH_OVERLAP' };

        let source = envRoot;
        let destination = target;
        if (mode === 'restore') {
            source = target;
            destination = envRoot;
            if (!fs.existsSync(source) || !backupService.isEnvRoot(source))
                return { ok: false, code: 'NOT_AN_ENV' };
        } else if (!(await backupService.isEmptyDir(destination))) {
            return { ok: false, code: 'TARGET_NOT_EMPTY' };
        }

        const taskId = `backup-${Date.now().toString(36)}`;
        const task = { id: taskId, child: null, cancelled: false };
        backupTask = task;
        const started = Date.now();
        let safetyPath = '';

        try {
            if (mode === 'restore' && safetyBackup) {
                const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
                safetyPath = `${envRoot}.bak-${stamp}`;
                sendBackupEvent(event, {
                    type: 'stage',
                    stage: 'safety',
                    label: `备份当前环境 → ${path.basename(safetyPath)}`
                });
                const guard = await backupService.runRobocopy({
                    source: envRoot,
                    target: safetyPath,
                    onSpawn: (child) => {
                        task.child = child;
                        if (task.cancelled) backupService.killTree(child);
                    },
                    onLine: (line) => sendBackupEvent(event, { type: 'log', line })
                });
                if (guard.code >= 8 || task.cancelled) {
                    const code = task.cancelled ? 'CANCELLED' : 'SAFETY_BACKUP_FAILED';
                    sendBackupEvent(event, { type: 'done', ok: false, code, copied: guard.copied });
                    return { ok: false, code, safetyPath };
                }
            }

            const totalFiles = mode === 'restore' ? 0 : (await backupService.dirStats(source)).files;
            sendBackupEvent(event, {
                type: 'stage',
                stage: 'copy',
                label: mode === 'restore' ? '还原环境' : mode === 'migrate' ? '迁移环境' : '备份环境',
                totalFiles
            });

            const result = await backupService.runRobocopy({
                source,
                target: destination,
                totalFiles,
                onSpawn: (child) => {
                    task.child = child;
                    if (task.cancelled) backupService.killTree(child);
                },
                onFile: (copied, bytes) =>
                    sendBackupEvent(event, { type: 'progress', copied, bytes, totalFiles }),
                onLine: (line) => sendBackupEvent(event, { type: 'log', line })
            });

            const cancelled = task.cancelled;
            const ok = !cancelled && result.code >= 0 && result.code <= 7;
            // robocopy's exit code is a number the UI cannot translate, so it is
            // reported as one stable code and the detail stays in the task log.
            const code = cancelled ? 'CANCELLED' : ok ? 'OK' : 'ROBOCOPY_FAILED';
            sendLog(
                `[Backup] ${mode} → ${destination}: ${ok ? 'ok' : `robocopy exit ${result.code}`} (${result.copied} files)`,
                ok ? 'system' : 'error'
            );
            const seconds = Math.round((Date.now() - started) / 1000);
            if (ok) {
                appendHistory({
                    at: new Date().toISOString(),
                    mode,
                    target: destination,
                    bytes: result.bytes,
                    files: result.copied,
                    seconds,
                    safetyPath
                });
            }
            sendBackupEvent(event, {
                type: 'done',
                ok,
                code,
                copied: result.copied,
                bytes: result.bytes,
                seconds
            });
            return {
                ok,
                code,
                copied: result.copied,
                bytes: result.bytes,
                target: destination,
                safetyPath,
                seconds
            };
        } catch (error) {
            // Surface a terminal event so the background dock cannot stay stuck on
            // a running backup after an unexpected filesystem/robocopy failure.
            const code = error.code || 'FAILED';
            sendLog(`[Backup] ${mode} failed: ${error.message}`, 'error');
            sendBackupEvent(event, { type: 'done', ok: false, code, copied: 0, bytes: 0, seconds: 0 });
            return { ok: false, code, message: error.message, safetyPath };
        } finally {
            backupTask = null;
        }
    });

    ipcMain.handle('backup-cancel', () => {
        if (!backupTask) return { ok: false, code: 'NO_TASK' };
        backupTask.cancelled = true;
        backupService.killTree(backupTask.child);
        return { ok: true };
    });

    function historyFile() {
        return path.join(getLauncherDir(), 'launcher-data', 'backup-history.json');
    }

    function readHistory() {
        const fs = require('fs');
        try {
            const list = JSON.parse(fs.readFileSync(historyFile(), 'utf8'));
            return Array.isArray(list) ? list : [];
        } catch (_error) {
            return [];
        }
    }

    function appendHistory(entry) {
        const fs = require('fs');
        try {
            fs.mkdirSync(path.dirname(historyFile()), { recursive: true });
            const list = [entry, ...readHistory()].slice(0, 50);
            fs.writeFileSync(historyFile(), JSON.stringify(list, null, 2), 'utf8');
        } catch (error) {
            console.error('[Backup] could not record history:', error);
        }
    }

    ipcMain.handle('backup-history', () => ({ ok: true, items: readHistory() }));

    ipcMain.handle('backup-history-clear', () => {
        const fs = require('fs');
        try {
            // A fresh install has never written history; the directory may not exist.
            fs.mkdirSync(path.dirname(historyFile()), { recursive: true });
            fs.writeFileSync(historyFile(), '[]', 'utf8');
            return { ok: true };
        } catch (error) {
            return { ok: false, message: error.message };
        }
    });

    ipcMain.handle('backup-reveal', async (event, target) => {
        const fs = require('fs');
        const candidate = String(target || '');
        if (!candidate || !fs.existsSync(candidate)) return { ok: false, code: 'NOT_FOUND' };
        // "Reveal" means show in the file manager, NOT open with the default
        // handler: shell.openPath would *execute* a .exe/.bat/.lnk target. Use
        // showItemInFolder, which only selects the item in Explorer.
        require('electron').shell.showItemInFolder(candidate);
        return { ok: true, message: '' };
    });
};

// Read by the environment module: pip and backup write to the same environment.
module.exports.isRunning = () => Boolean(backupTask);

'use strict';

/** Best-effort checkpoint written before an update mutates the install. */

const fs = require('fs');
const environment = require('../environment.cjs');
const customNodes = require('../custom-nodes-service.cjs');
const envService = require('../env-service.cjs');
const snapshot = require('../env-snapshot.cjs');
const { run } = require('../child-run.cjs');

/**
 * Before-update checkpoint, called by the extension update flows and the kernel
 * upgrade. Best-effort by contract: it must NEVER block or fail the update —
 * a snapshot miss is a warning line, the user's update proceeds either way.
 * Skips writing when the newest snapshot already matches the live state
 * (update-all runs this once, but repeated single-node updates within minutes
 * would otherwise bury the list in identical checkpoints).
 */
async function autoBeforeUpdate(ctx, settingsOverride, makeReadFullCommit) {
    if (!ctx) return '';
    const { sendLog, getSettings, getComfyDir, isKernelBusy, isEnvBusy } = ctx;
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
}

module.exports = { autoBeforeUpdate };

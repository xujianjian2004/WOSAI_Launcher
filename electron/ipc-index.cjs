'use strict';

/**
 * Register the whole IPC surface from one place: builds the shared context
 * (settings/env helpers, WOSAI plugin service, busy flags) and hands it to each
 * domain registrar. Keeps main.cjs focused on app lifecycle.
 */
const { createWosaiService } = require('./wosai-service.cjs');
const registerWindowIpc = require('./ipc/window.cjs');
const registerSettingsIpc = require('./ipc/settings.cjs');
const registerEnvIpc = require('./ipc/env.cjs');
const registerBackupIpc = require('./ipc/backup.cjs');
const registerCustomNodesIpc = require('./ipc/custom-nodes.cjs');
const registerInstallIpc = require('./ipc/install.cjs');
const registerModelsIpc = require('./ipc/models.cjs');
const registerPackageIpc = require('./ipc/package.cjs');
const registerRenderGuardIpc = require('./ipc/render-guard.cjs');
const registerUpdateIpc = require('./ipc/update.cjs');
const registerDiagnosticsIpc = require('./ipc/diagnostics.cjs');
const registerAnnouncementIpc = require('./ipc/announcement.cjs');
const registerEnvironmentsIpc = require('./ipc/environments.cjs');
const registerPortIpc = require('./ipc/port.cjs');
const registerWorkflowIpc = require('./ipc/workflow.cjs');
const registerModelToolsIpc = require('./ipc/modeltools.cjs');
const registerKernelUpgradeIpc = require('./ipc/kernel-upgrade.cjs');
const registerSnapshotIpc = require('./ipc/snapshot.cjs');
const registerFloatWindowIpc = require('./ipc/float-window.cjs');

function bootstrapIpc(base) {
    const {
        sendLog,
        sendStatus,
        getSettings,
        mergeWithSavedSettings,
        getComfyDir,
        getLauncherDir,
        describeEnvironment,
        resolvePythonForSettings,
        configPath,
        comfyIpc,
        floatWindow,
        getMainWindow,
        applyGitSafeDir,
        rememberWindowBackground,
        windowMaterial,
        resetComfyDirCache,
        invalidateSettingsCache,
        applyProxy,
        applyHotkeys
    } = base;

    // WOSAI-ComfyUI plugin installation (public main source snapshots only).
    const wosaiService = createWosaiService({
        getRoot: getComfyDir,
        getSettings,
        isComfyRunning: () => comfyIpc.isRunning(),
        log: (message) => sendLog(message, 'system'),
        onProgress: (progress) => {
            const win = getMainWindow();
            if (win && !win.isDestroyed()) win.webContents.send('wosai-progress', progress);
        }
    });

    const ipcContext = {
        sendLog,
        sendStatus,
        getSettings,
        mergeWithSavedSettings,
        getComfyDir,
        getLauncherDir,
        describeEnvironment,
        resolvePythonForSettings,
        configPath,
        floatWindow,
        wosaiService,
        isComfyRunning: () => comfyIpc.isRunning(),
        getRuntimePort: () => comfyIpc.getRuntimePort(),
        applyGitSafeDir,
        isEnvBusy: () => registerEnvIpc.isRunning(),
        isBackupBusy: () => registerBackupIpc.isRunning(),
        isKernelBusy: () => registerKernelUpgradeIpc.isBusy(),
        isExtensionBusy: () => registerCustomNodesIpc.isBusy() || registerPackageIpc.isBusy(),
        getMainWindow,
        rememberWindowBackground,
        windowMaterial,
        resetComfyDirCache,
        invalidateSettingsCache,
        applyProxy,
        applyHotkeys
    };

    const registrars = [
        registerWindowIpc,
        comfyIpc,
        registerSettingsIpc,
        registerEnvIpc,
        registerBackupIpc,
        registerCustomNodesIpc,
        registerInstallIpc,
        registerModelsIpc,
        registerPackageIpc,
        registerRenderGuardIpc,
        registerUpdateIpc,
        registerDiagnosticsIpc,
        registerAnnouncementIpc,
        registerEnvironmentsIpc,
        registerPortIpc,
        registerWorkflowIpc,
        registerModelToolsIpc,
        registerKernelUpgradeIpc,
        registerSnapshotIpc,
        registerFloatWindowIpc
    ];
    for (const register of registrars) register(ipcContext);

    return { wosaiService };
}

module.exports = { bootstrapIpc };

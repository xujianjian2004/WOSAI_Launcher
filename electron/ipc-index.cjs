'use strict';

/**
 * Register the whole IPC surface from one place: builds the shared context
 * (settings/env helpers, PS-bridge service, busy flags) and hands it to each
 * domain registrar. Keeps main.cjs focused on app lifecycle.
 */
const { createPSBridgeService } = require('./ps-bridge-service.cjs');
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
    const psBridgeService = createPSBridgeService({
        getRoot: getComfyDir,
        getSettings,
        isComfyRunning: () => comfyIpc.isRunning(),
        log: (message) => sendLog(message, 'system'),
        onProgress: (progress) => {
            const win = getMainWindow();
            if (win && !win.isDestroyed()) win.webContents.send('ps-bridge-progress', progress);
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
        psBridgeService,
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
        registerSnapshotIpc
    ];
    for (const register of registrars) register(ipcContext);

    return { psBridgeService };
}

module.exports = { bootstrapIpc };

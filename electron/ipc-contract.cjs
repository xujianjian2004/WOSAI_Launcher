/**
 * Single source of truth for the main ⇄ renderer IPC surface.
 *
 * Every channel lives here exactly once. preload.cjs generates its API from
 * this table, and scripts/main-wiring.test.cjs asserts that every declared
 * invoke channel has an ipcMain.handle registration and every event channel
 * is actually sent by main. Adding a channel in only one place (a handler
 * nobody can call, a preload method nobody serves, a listener for an event
 * that never fires) turns into a failing test instead of a runtime surprise.
 *
 * Conventions:
 *  - INVOKE_METHODS maps the renderer-facing method name to the channel it
 *    forwards to; argument lists pass through untouched.
 *  - EVENTS declares push channels and the method name used to subscribe.
 *    Subscribing returns an unsubscribe closure, matching the old hand-written
 *    preload contract the renderer already relies on.
 *  - The 'log' channel keeps its legacy pair (onLog / removeLogListener with
 *    a raw callback) because the App stores the callback identity to remove it
 *    later; preload hand-writes those two and the table only records the
 *    channel so the send-side check covers it.
 */

const INVOKE_METHODS = {
    // ComfyUI lifecycle
    startComfy: 'start-comfy',
    stopComfy: 'stop-comfy',
    openTerminal: 'open-terminal',
    openDirectory: 'open-directory',
    getQuickDirectories: 'quick-directories',
    gitCommand: 'git-command',
    openUrl: 'open-url',

    // Dialogs, shell, misc
    selectDirectory: 'select-directory',
    selectFile: 'select-file',
    exportLogs: 'export-logs',
    createModelSymlink: 'create-model-symlink',
    copyText: 'copy-text',
    setWindowBackground: 'appearance-background',
    getWindowMaterial: 'window-material-get',
    setWindowMaterial: 'window-material-set',
    setWindowTheme: 'window-theme-set',

    // Settings & environment
    loadSettings: 'load-settings',
    saveSettings: 'save-settings',
    getEnvironmentInfo: 'get-environment-info',
    getHardwareStats: 'hardware-stats',
    getLauncherVersion: 'get-launcher-version',
    testMirrors: 'mirror-test',

    // Python package management
    getEnvPackages: 'env-packages',
    getEnvVersions: 'env-versions',
    installEnvPackage: 'env-install',
    installEnvWheel: 'env-install-whl',
    installEnvSource: 'env-install-source',
    installEnvSpecs: 'env-install-specs',
    uninstallEnvPackage: 'env-uninstall',
    checkEnvConflicts: 'env-check',
    exportEnvRequirements: 'env-export',
    importEnvRequirements: 'env-import',
    cancelEnvTask: 'env-task-cancel',
    getDepsReport: 'env-deps-report',

    // Backup
    backupPrecheck: 'backup-precheck',
    getBackupHistory: 'backup-history',
    clearBackupHistory: 'backup-history-clear',
    revealPath: 'backup-reveal',
    runBackup: 'backup-run',
    cancelBackup: 'backup-cancel',

    // WOSAI-ComfyUI plugin service
    getWosaiStatus: 'get-wosai-status',
    updateWosai: 'update-wosai',
    openWosaiDirectory: 'open-wosai-directory',

    // Custom nodes (extensions)
    listCustomNodes: 'custom-nodes-list',
    setCustomNodeEnabled: 'custom-node-set-enabled',
    uninstallCustomNode: 'custom-node-uninstall',
    installCustomNode: 'custom-node-install',
    getExtensionInstallStatus: 'custom-node-install-status',
    updateCustomNode: 'custom-node-update',
    updateAllCustomNodes: 'custom-node-update-all',
    checkCustomNodeUpdates: 'custom-node-updates',
    getCustomNodeRefs: 'custom-node-refs',
    checkoutCustomNode: 'custom-node-checkout',
    searchExtensions: 'custom-nodes-registry',

    // Window controls
    minimizeWindow: 'minimize-window',
    maximizeWindow: 'maximize-window',
    closeWindow: 'close-window',
    windowCloseAction: 'window-close-action',

    // Desktop always-on-top float window
    getFloatWindow: 'float-window-get',
    setFloatWindow: 'float-window-set',
    syncFloatWindow: 'float-window-sync',
    resizeFloatWindow: 'float-window-resize',
    focusMainWindow: 'float-window-focus-main',
    closeFloatWindow: 'float-window-close',

    // Version switch maintenance script
    runUpdateScript: 'run-update-script',

    // ComfyUI install wizard
    installCheckState: 'install-check-state',
    installDetectPython: 'install-detect-python',
    installPreflight: 'install-preflight',
    installRun: 'install-run',
    installCancel: 'install-cancel',

    // External model libraries
    listModelLibraries: 'models-list',
    addModelLibrary: 'models-add',
    rescanModelLibrary: 'models-rescan',
    applyModelLibraries: 'models-apply',

    // Package manifest updates
    packagePreview: 'package-preview',
    packageApply: 'package-apply',

    // Render guard (GPU crash recovery)
    getRenderGuard: 'render-guard-get',
    setRenderGuardMode: 'render-guard-set',
    relaunchForRenderGuard: 'render-guard-relaunch',

    // Launcher self-update
    updateCheck: 'update-check',
    updateDownload: 'update-download',
    updateInstall: 'update-install',

    // Diagnostics bundle (console export)
    createLogPackage: 'log-package-create',

    // Announcements
    getAnnouncements: 'announcement-get',

    // Multi-environment roster
    envList: 'env-list',
    envAdd: 'env-add',
    envSetActive: 'env-set-active',
    envRemove: 'env-remove',
    envRename: 'env-rename',

    // Port diagnostics (Console)
    getPortStatus: 'port-status',
    killPortOwner: 'port-kill',

    // Settings portability + custom banner (batch: experience details)
    exportSettings: 'settings-export',
    importSettings: 'settings-import',
    getCustomBanner: 'banner-custom-get',
    setCustomBanner: 'banner-custom-set',
    readBannerImage: 'banner-custom-read',
    setCustomBannerData: 'banner-custom-set-data',
    getCloseAction: 'close-action-get',

    // Workflow library
    listWorkflows: 'workflow-list',
    importWorkflow: 'workflow-import',
    renameWorkflow: 'workflow-rename',
    deleteWorkflow: 'workflow-delete',
    createWorkflowCategory: 'workflow-category-create',
    exportWorkflowApi: 'workflow-export-api',
    scanWorkflowPlugins: 'workflow-scan-plugins',

    // Model tools (duplicates + metadata sidecar)
    scanModelDuplicates: 'model-dupes-scan',
    cancelModelDuplicates: 'model-dupes-cancel',
    deleteModelDuplicates: 'model-dupes-delete',
    searchModelMeta: 'modelmeta-search',
    getCivitaiDetail: 'modelmeta-civitai-detail',
    saveModelMeta: 'modelmeta-save',

    // Environment snapshots (logical checkpoints under .wosai/snapshots)
    listSnapshots: 'snapshot-list',
    createSnapshot: 'snapshot-create',
    restoreSnapshot: 'snapshot-restore',
    deleteSnapshot: 'snapshot-delete',

    // Kernel upgrade safety
    kernelUpgradeInPlace: 'kernel-upgrade-inplace',
    kernelUpgradeCancel: 'kernel-upgrade-cancel',
    kernelSyncSource: 'kernel-sync-source',
    frontendVersions: 'frontend-versions',
    frontendHistory: 'frontend-history',
    frontendHistoryPush: 'frontend-history-push'
};

const EVENTS = {
    onBackupTask: 'backup-task',
    onSnapshotTask: 'snapshot-task',
    onEnvTask: 'env-task',
    onComfyStatus: 'comfy-status',
    onWosaiProgress: 'wosai-progress',
    onExtensionInstallProgress: 'extension-install-progress',
    onExtensionUpdateProgress: 'extension-update-progress',
    onFloatWindowState: 'float-window-state',
    onFloatSync: 'float-sync',
    onCloseRequested: 'close-requested',
    onInstallLog: 'install-log',
    onInstallProgress: 'install-progress',
    onInstallDone: 'install-done',
    onPackageProgress: 'package-progress',
    onUpdateProgress: 'update-progress',
    onHotkeyStartStop: 'hotkey-start-stop',
    // Legacy raw-callback channel; preload hand-writes onLog/removeLogListener.
    _log: 'log'
};

/** All invoke channels, deduplicated (Object.values is enough — names are 1:1). */
const invokeChannels = () => [...new Set(Object.values(INVOKE_METHODS))];

/** All push channels main may send, including the legacy 'log'. */
const eventChannels = () => [...new Set(Object.values(EVENTS))];

module.exports = { INVOKE_METHODS, EVENTS, invokeChannels, eventChannels };

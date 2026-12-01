const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    startComfy: (settings, mode) => ipcRenderer.invoke('start-comfy', settings, mode),
    stopComfy: () => ipcRenderer.invoke('stop-comfy'),
    openTerminal: (settings) => ipcRenderer.invoke('open-terminal', settings),
    openDirectory: (relativePath) => ipcRenderer.invoke('open-directory', relativePath),
    gitCommand: (command, settings) => ipcRenderer.invoke('git-command', command, settings),
    openUrl: (url) => ipcRenderer.invoke('open-url', url),
    selectDirectory: () => ipcRenderer.invoke('select-directory'),
    selectFile: (filters) => ipcRenderer.invoke('select-file', filters),
    exportLogs: (payload) => ipcRenderer.invoke('export-logs', payload),
    createModelSymlink: (sourcePath) => ipcRenderer.invoke('create-model-symlink', sourcePath),
    loadSettings: () => ipcRenderer.invoke('load-settings'),
    saveSettings: (settings) => ipcRenderer.invoke('save-settings', settings),
    getEnvironmentInfo: (settings) => ipcRenderer.invoke('get-environment-info', settings),
    getHardwareStats: () => ipcRenderer.invoke('hardware-stats'),
    getEnvPackages: (settings) => ipcRenderer.invoke('env-packages', settings),
    getEnvVersions: (settings, name) => ipcRenderer.invoke('env-versions', settings, name),
    installEnvPackage: (settings, payload) => ipcRenderer.invoke('env-install', settings, payload),
    installEnvWheel: (settings, payload) => ipcRenderer.invoke('env-install-whl', settings, payload),
    installEnvSource: (settings, payload) => ipcRenderer.invoke('env-install-source', settings, payload),
    uninstallEnvPackage: (settings, payload) => ipcRenderer.invoke('env-uninstall', settings, payload),
    checkEnvConflicts: (settings) => ipcRenderer.invoke('env-check', settings),
    exportEnvRequirements: (settings) => ipcRenderer.invoke('env-export', settings),
    importEnvRequirements: (settings) => ipcRenderer.invoke('env-import', settings),
    cancelEnvTask: () => ipcRenderer.invoke('env-task-cancel'),
    backupPrecheck: (settings, payload) => ipcRenderer.invoke('backup-precheck', settings, payload),
    getDepsReport: (settings) => ipcRenderer.invoke('env-deps-report', settings),
    installEnvSpecs: (settings, payload) => ipcRenderer.invoke('env-install-specs', settings, payload),
    getBackupHistory: () => ipcRenderer.invoke('backup-history'),
    clearBackupHistory: () => ipcRenderer.invoke('backup-history-clear'),
    revealPath: (target) => ipcRenderer.invoke('backup-reveal', target),
    runBackup: (settings, payload) => ipcRenderer.invoke('backup-run', settings, payload),
    cancelBackup: () => ipcRenderer.invoke('backup-cancel'),
    onBackupTask: (callback) => {
        const listener = (_event, payload) => callback(payload);
        ipcRenderer.on('backup-task', listener);
        return () => ipcRenderer.removeListener('backup-task', listener);
    },
    onEnvTask: (callback) => {
        const listener = (_event, payload) => callback(payload);
        ipcRenderer.on('env-task', listener);
        return () => ipcRenderer.removeListener('env-task', listener);
    },
    testMirrors: (urls) => ipcRenderer.invoke('mirror-test', urls),
    getLauncherVersion: () => ipcRenderer.invoke('get-launcher-version'),
    onLog: (callback) => ipcRenderer.on('log', callback),
    removeLogListener: (callback) => ipcRenderer.removeListener('log', callback),
    onComfyStatus: (callback) => {
        const listener = (_event, status) => callback(status);
        ipcRenderer.on('comfy-status', listener);
        return () => ipcRenderer.removeListener('comfy-status', listener);
    },
    // PS Bridge node installation
    getPSBridgeStatus: () => ipcRenderer.invoke('get-ps-bridge-status'),
    updatePSBridge: () => ipcRenderer.invoke('update-ps-bridge'),
    openPSBridgeDirectory: () => ipcRenderer.invoke('open-ps-bridge-directory'),
    onPSBridgeProgress: (callback) => {
        const listener = (_event, progress) => callback(progress);
        ipcRenderer.on('ps-bridge-progress', listener);
        return () => ipcRenderer.removeListener('ps-bridge-progress', listener);
    },

    // Custom node (extension) management
    listCustomNodes: (settings) => ipcRenderer.invoke('custom-nodes-list', settings),
    setCustomNodeEnabled: (settings, dirName, enabled) => ipcRenderer.invoke('custom-node-set-enabled', settings, dirName, enabled),
    uninstallCustomNode: (settings, dirName) => ipcRenderer.invoke('custom-node-uninstall', settings, dirName),
    installCustomNode: (settings, url) => ipcRenderer.invoke('custom-node-install', settings, url),
    getExtensionInstallStatus: () => ipcRenderer.invoke('custom-node-install-status'),
    onExtensionInstallProgress: (callback) => {
        const listener = (_event, progress) => callback(progress);
        ipcRenderer.on('extension-install-progress', listener);
        return () => ipcRenderer.removeListener('extension-install-progress', listener);
    },
    updateCustomNode: (settings, dirName) => ipcRenderer.invoke('custom-node-update', settings, dirName),
    updateAllCustomNodes: (settings, dirNames) => ipcRenderer.invoke('custom-node-update-all', settings, dirNames),
    checkCustomNodeUpdates: (settings, items) => ipcRenderer.invoke('custom-node-updates', settings, items),
    getCustomNodeRefs: (settings, dirName) => ipcRenderer.invoke('custom-node-refs', settings, dirName),
    checkoutCustomNode: (settings, dirName, ref) => ipcRenderer.invoke('custom-node-checkout', settings, dirName, ref),
    searchExtensions: (query, page) => ipcRenderer.invoke('custom-nodes-registry', query, page),

    // Window Controls
    minimizeWindow: () => ipcRenderer.invoke('minimize-window'),
    maximizeWindow: () => ipcRenderer.invoke('maximize-window'),
    closeWindow: () => ipcRenderer.invoke('close-window'),

    // ============================================
    // License API (Reserved for future use)
    // ============================================
    licenseGetMachineId: () => ipcRenderer.invoke('license-get-machine-id'),
    licenseGetStatus: () => ipcRenderer.invoke('license-get-status'),
    licenseActivate: (licenseKey) => ipcRenderer.invoke('license-activate', licenseKey),
    licenseCheckFeature: (feature) => ipcRenderer.invoke('license-check-feature', feature),

    // ============================================
    // Update API (Reserved for future use)
    // ============================================
    updateCheck: () => ipcRenderer.invoke('update-check'),
    updateGetStatus: () => ipcRenderer.invoke('update-get-status'),
    updateGetVersion: () => ipcRenderer.invoke('update-get-version'),

    // Run update script after version switch
    runUpdateScript: () => ipcRenderer.invoke('run-update-script')
});

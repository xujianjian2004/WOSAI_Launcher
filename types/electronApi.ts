// Global Window.electronAPI declaration. Kept in its own module so the
// public type barrel (../types.ts) stays small; the barrel imports this file
// for its side effect and tsconfig include also picks it up.
import type {
    AppSettings,
    CustomNodeListResult,
    CustomNodeRefs,
    EnvironmentSummary,
    ExtensionAction,
    ExtensionUpdateProgress,
    FloatWindowSnapshot,
    FloatWindowSyncPayload,
    ModelLibrary,
    QuickDirectory,
    RegistryResult,
    RunMode,
    SnapshotEntry,
    SnapshotRestoreReport,
    WindowMaterialChoice,
    WindowMaterialInfo,
    WorkflowItem
} from './app';
import type {
    BackupCheck,
    BackupHistoryItem,
    BackupMode,
    BackupRunResult,
    BackupTaskEvent,
    DependencyReport,
    EnvActionResult,
    EnvPackagesResult,
    EnvTaskEvent,
    EnvironmentInfo,
    HardwareStats
} from './environment';
import type {
    InstallPreflight,
    InstallProgress,
    InstallResult,
    InstallState,
    PackageApplyReport,
    PackagePreview,
    PackageProgressEvent
} from './install';
import type {
    AnnouncementItem,
    WosaiProgress,
    WosaiResult,
    WosaiStatus,
    RenderGuardInfo,
    RenderGuardState,
    RenderMode,
    UpdateCheckResult,
    UpdateProgressEvent
} from './runtime';

// Define the interface for the Electron API exposed via contextBridge
declare global {
    interface Window {
        electronAPI: {
            startComfy: (settings: AppSettings, mode: RunMode) => Promise<void>;
            stopComfy: () => Promise<void>;
            openTerminal: (settings: AppSettings) => Promise<void>;
            openDirectory: (relativePath: string) => Promise<void>;
            getQuickDirectories: () => Promise<QuickDirectory[]>;
            gitCommand: (command: string, settings: AppSettings) => Promise<string>;
            openUrl: (url: string) => Promise<void>;
            selectDirectory: () => Promise<string | null>;
            selectFile: (filters?: { name: string; extensions: string[] }[]) => Promise<string | null>;
            exportLogs: (payload: {
                content: string;
                fileName?: string;
            }) => Promise<{ success: boolean; canceled: boolean; filePath?: string; error?: string }>;
            createModelSymlink: (
                sourcePath: string
            ) => Promise<{ success: boolean; message: string; error?: string }>;
            loadSettings: () => Promise<AppSettings | null>;
            /** Mirror the palette's page colour into the window chrome. */
            setWindowBackground: (background: string) => Promise<boolean>;
            /** Resolved native window material (choice × OS gates × render guard). */
            getWindowMaterial: () => Promise<WindowMaterialInfo>;
            setWindowMaterial: (
                payload: { choice?: WindowMaterialChoice; strength?: number } | WindowMaterialChoice
            ) => Promise<WindowMaterialInfo | null>;
            /** Sync the window's native dark-mode attribute with the palette polarity. */
            setWindowTheme: (mode: 'dark' | 'light' | 'system') => Promise<boolean>;
            /** Copy plain text through Electron, which also works from file://. */
            copyText: (text: string) => Promise<boolean>;
            saveSettings: (settings: AppSettings) => Promise<boolean>;
            getEnvironmentInfo: (settings: AppSettings) => Promise<EnvironmentInfo>;
            getHardwareStats: () => Promise<HardwareStats>;
            getEnvPackages: (settings: AppSettings) => Promise<EnvPackagesResult>;
            getEnvVersions: (
                settings: AppSettings,
                name: string
            ) => Promise<{ ok: boolean; code?: string; versions: string[]; source?: string }>;
            installEnvPackage: (
                settings: AppSettings,
                payload: { spec: string; upgrade?: boolean }
            ) => Promise<EnvActionResult>;
            installEnvWheel: (settings: AppSettings, payload: { path: string }) => Promise<EnvActionResult>;
            installEnvSource: (settings: AppSettings, payload: { dir: string }) => Promise<EnvActionResult>;
            uninstallEnvPackage: (
                settings: AppSettings,
                payload: { name: string }
            ) => Promise<EnvActionResult>;
            checkEnvConflicts: (settings: AppSettings) => Promise<EnvActionResult>;
            exportEnvRequirements: (settings: AppSettings) => Promise<EnvActionResult>;
            importEnvRequirements: (settings: AppSettings) => Promise<EnvActionResult>;
            cancelEnvTask: () => Promise<{ ok: boolean; code?: string }>;
            onEnvTask: (callback: (event: EnvTaskEvent) => void) => () => void;
            backupPrecheck: (settings: AppSettings, payload: { target?: string }) => Promise<BackupCheck>;
            getDepsReport: (settings: AppSettings) => Promise<DependencyReport>;
            installEnvSpecs: (
                settings: AppSettings,
                payload: { specs: string[] }
            ) => Promise<EnvActionResult>;
            getBackupHistory: () => Promise<{ ok: boolean; items: BackupHistoryItem[] }>;
            clearBackupHistory: () => Promise<{ ok: boolean }>;
            revealPath: (target: string) => Promise<{ ok: boolean; code?: string; message?: string }>;
            runBackup: (
                settings: AppSettings,
                payload: { mode: BackupMode; target: string; safetyBackup: boolean }
            ) => Promise<BackupRunResult>;
            cancelBackup: () => Promise<{ ok: boolean; code?: string }>;
            onBackupTask: (callback: (event: BackupTaskEvent) => void) => () => void;
            listSnapshots: (settings: AppSettings) => Promise<{
                ok: boolean;
                code?: string;
                dir?: string;
                restoring?: boolean;
                entries?: SnapshotEntry[];
            }>;
            createSnapshot: (
                settings: AppSettings,
                payload: { note?: string }
            ) => Promise<{ ok: boolean; code?: string; message?: string; file?: string }>;
            restoreSnapshot: (
                settings: AppSettings,
                payload: { file: string }
            ) => Promise<{
                ok: boolean;
                code?: string;
                message?: string;
                report?: SnapshotRestoreReport;
            }>;
            deleteSnapshot: (
                settings: AppSettings,
                payload: { file: string }
            ) => Promise<{ ok: boolean; code?: string; message?: string }>;
            onSnapshotTask: (
                callback: (event: {
                    type: 'restore-start' | 'restore-progress' | 'restore-done' | 'restore-error';
                    file?: string;
                    percent?: number;
                    label?: string;
                    phase?: 'backup' | 'restore';
                    message?: string;
                    safetyPath?: string;
                    report?: SnapshotRestoreReport;
                }) => void
            ) => () => void;
            testMirrors: (
                urls: string[]
            ) => Promise<{ ok: boolean; message?: string; latency: Record<string, number | null> }>;
            getLauncherVersion: () => Promise<{ version: string; buildDate: string }>;
            onLog: (
                callback: (
                    event: unknown,
                    batch: Array<{ message: string; type: 'info' | 'error' | 'system'; ts?: number }>
                ) => void
            ) => void;
            removeLogListener: (
                callback: (
                    event: unknown,
                    batch: Array<{ message: string; type: 'info' | 'error' | 'system'; ts?: number }>
                ) => void
            ) => void;
            onComfyStatus: (
                callback: (status: {
                    phase: 'starting' | 'running' | 'stopping' | 'stopped' | 'crashed';
                    code?: number | null;
                }) => void
            ) => () => void;
            // Sync the dependencies of the freshly checked-out version
            runUpdateScript: () => Promise<{ success: boolean; message?: string }>;
            // WOSAI-ComfyUI plugin installation
            getWosaiStatus: () => Promise<WosaiStatus>;
            updateWosai: () => Promise<WosaiResult>;
            openWosaiDirectory: () => Promise<{ success: boolean; message?: string }>;
            onWosaiProgress: (callback: (progress: WosaiProgress) => void) => () => void;

            // Custom node (extension) management
            listCustomNodes: (settings: AppSettings) => Promise<CustomNodeListResult>;
            setCustomNodeEnabled: (
                settings: AppSettings,
                dirName: string,
                enabled: boolean
            ) => Promise<ExtensionAction>;
            uninstallCustomNode: (settings: AppSettings, dirName: string) => Promise<ExtensionAction>;
            installCustomNode: (settings: AppSettings, url: string) => Promise<ExtensionAction>;
            getExtensionInstallStatus: () => Promise<{
                ok: boolean;
                busy: boolean;
                progress: { url: string; stage: string; percent: number } | null;
            }>;
            onExtensionInstallProgress: (
                callback: (progress: {
                    url: string;
                    stage: 'clone' | 'deps' | 'done';
                    percent: number;
                }) => void
            ) => () => void;
            onExtensionUpdateProgress: (callback: (progress: ExtensionUpdateProgress) => void) => () => void;
            updateCustomNode: (settings: AppSettings, dirName: string) => Promise<ExtensionAction>;
            updateAllCustomNodes: (
                settings: AppSettings,
                dirNames: string[]
            ) => Promise<{
                ok: boolean;
                code?: string;
                message?: string;
                updated?: string[];
                failed?: { dirName: string; code: string; message: string }[];
            }>;
            checkCustomNodeUpdates: (
                settings: AppSettings,
                items: { dirName: string; hash: string; branch: string; isGit: boolean; remote?: string }[]
            ) => Promise<{
                ok: boolean;
                code?: string;
                message?: string;
                updates: Record<
                    string,
                    { status: 'behind' | 'current' | 'unknown' | 'unreachable'; remoteHash: string }
                >;
                unreachable?: number;
                checked?: number;
            }>;
            getCustomNodeRefs: (settings: AppSettings, dirName: string) => Promise<CustomNodeRefs>;
            checkoutCustomNode: (
                settings: AppSettings,
                dirName: string,
                ref: string
            ) => Promise<ExtensionAction>;
            searchExtensions: (query: string, page: number) => Promise<RegistryResult>;

            // Window controls
            minimizeWindow: () => Promise<void>;
            maximizeWindow: () => Promise<void>;
            closeWindow: () => Promise<void>;
            windowCloseAction: (payload: {
                action: 'quit' | 'tray' | 'cancel';
                remember?: boolean;
                rememberOnly?: boolean;
            }) => Promise<boolean>;
            /** Desktop always-on-top task/status float window. */
            getFloatWindow: () => Promise<FloatWindowSnapshot>;
            setFloatWindow: (enabled: boolean) => Promise<{ enabled: boolean }>;
            syncFloatWindow: (payload: FloatWindowSyncPayload) => Promise<boolean>;
            resizeFloatWindow: (height: number) => Promise<boolean>;
            focusMainWindow: () => Promise<boolean>;
            closeFloatWindow: () => Promise<boolean>;
            onFloatWindowState: (callback: (state: { enabled: boolean }) => void) => () => void;
            onFloatSync: (callback: (state: FloatWindowSyncPayload) => void) => () => void;
            onCloseRequested: (callback: () => void) => () => void;

            // ComfyUI from-scratch installation
            installCheckState: (settings: AppSettings) => Promise<InstallState>;
            installDetectPython: (customPath?: string) => Promise<{
                ok: boolean;
                code?: string;
                message?: string;
                executable?: string;
                source?: string;
            }>;
            installPreflight: (targetDir: string) => Promise<InstallPreflight>;
            installRun: (
                settings: AppSettings,
                payload: { targetDir: string; basePython?: string }
            ) => Promise<{ ok: boolean; code?: string; message?: string; started?: boolean }>;
            installCancel: () => Promise<{ ok: boolean; code?: string }>;
            onInstallLog: (callback: (line: string) => void) => () => void;
            onInstallProgress: (callback: (progress: InstallProgress) => void) => () => void;
            onInstallDone: (callback: (result: InstallResult) => void) => () => void;

            // External model library management
            listModelLibraries: (settings: AppSettings) => Promise<{
                ok: boolean;
                code?: string;
                message?: string;
                libraries: ModelLibrary[];
                exists?: boolean;
                blocks?: string[];
                managed?: boolean;
                sourceExists?: boolean;
            }>;
            addModelLibrary: (
                settings: AppSettings,
                basePath: string,
                name?: string
            ) => Promise<{
                ok: boolean;
                code?: string;
                message?: string;
                library?: ModelLibrary;
                libraries?: ModelLibrary[];
                discovered?: number;
            }>;
            rescanModelLibrary: (
                settings: AppSettings,
                id: string
            ) => Promise<{ ok: boolean; code?: string; message?: string; libraries: ModelLibrary[] }>;
            applyModelLibraries: (
                settings: AppSettings,
                payload?: { libraries?: ModelLibrary[]; force?: boolean }
            ) => Promise<{ ok: boolean; code?: string; message?: string; file?: string; libraries?: number }>;

            // Package manifest update
            packagePreview: (rawJson: string) => Promise<PackagePreview>;
            packageApply: (rawJson: string) => Promise<PackageApplyReport>;
            onPackageProgress: (callback: (progress: PackageProgressEvent) => void) => () => void;

            // Render guard
            getRenderGuard: () => Promise<{ ok: boolean; current: RenderGuardInfo; state: RenderGuardState }>;
            setRenderGuardMode: (
                mode: RenderMode
            ) => Promise<{ ok: boolean; mode: RenderMode; requiresRestart: boolean }>;
            relaunchForRenderGuard: () => Promise<{ ok: boolean }>;

            // Launcher self-update
            updateCheck: () => Promise<UpdateCheckResult>;
            updateDownload: () => Promise<{
                ok: boolean;
                code?: string;
                message?: string;
                stagedExe?: string;
                version?: string;
            }>;
            updateInstall: (payload?: {
                stagedExe?: string;
                version?: string;
            }) => Promise<{ ok: boolean; code?: string; message?: string }>;
            onUpdateProgress: (callback: (progress: UpdateProgressEvent) => void) => () => void;

            // One-click diagnostics (bundled with the console export flow)
            createLogPackage: (payload?: { consoleLog?: string }) => Promise<{
                ok: boolean;
                canceled?: boolean;
                code?: string;
                message?: string;
                zipPath?: string;
            }>;

            // Remote announcements
            getAnnouncements: (force?: boolean) => Promise<{
                ok: boolean;
                code?: string;
                message?: string;
                items: AnnouncementItem[];
                fromCache?: boolean;
                stale?: boolean;
            }>;

            // Multi-environment
            envList: () => Promise<{ ok: boolean; activeEnvId: string; environments: EnvironmentSummary[] }>;
            envAdd: (payload: {
                name?: string;
                comfyDir: string;
                pythonPath?: string;
                gitPath?: string;
            }) => Promise<{
                ok: boolean;
                code?: string;
                message?: string;
                activeEnvId?: string;
                environments?: EnvironmentSummary[];
            }>;
            envSetActive: (id: string) => Promise<{
                ok: boolean;
                code?: string;
                message?: string;
                activeEnvId?: string;
                environments?: EnvironmentSummary[];
                settings?: AppSettings;
            }>;
            envRemove: (id: string) => Promise<{
                ok: boolean;
                code?: string;
                message?: string;
                activeEnvId?: string;
                environments?: EnvironmentSummary[];
            }>;
            envRename: (
                id: string,
                name: string
            ) => Promise<{ ok: boolean; code?: string; environments?: EnvironmentSummary[] }>;
            getPortStatus: () => Promise<{
                ok: boolean;
                port?: number;
                runtime?: boolean;
                inUse?: boolean;
                owners?: Array<{ pid: number; name: string }>;
                message?: string;
            }>;
            killPortOwner: (pid: number) => Promise<{ ok: boolean; message?: string }>;
            exportSettings: () => Promise<{
                ok: boolean;
                canceled?: boolean;
                path?: string;
                message?: string;
            }>;
            importSettings: () => Promise<{
                ok: boolean;
                canceled?: boolean;
                settings?: Partial<AppSettings>;
                message?: string;
            }>;
            getCustomBanner: () => Promise<{ ok: boolean; dataUrl?: string; message?: string }>;
            setCustomBanner: (
                sourcePath: string | null
            ) => Promise<{ ok: boolean; dataUrl?: string; message?: string }>;
            readBannerImage: (
                sourcePath: string | null
            ) => Promise<{ ok: boolean; dataUrl?: string; message?: string }>;
            setCustomBannerData: (
                dataUrl: string | null
            ) => Promise<{ ok: boolean; dataUrl?: string; message?: string }>;
            getCloseAction: () => Promise<'ask' | 'tray' | 'quit'>;
            listWorkflows: (settings: AppSettings) => Promise<{
                ok: boolean;
                root?: string;
                items: WorkflowItem[];
                categories: string[];
                message?: string;
            }>;
            importWorkflow: (
                settings: AppSettings,
                sourcePath: string,
                category: string
            ) => Promise<{ ok: boolean; file?: string; message?: string }>;
            renameWorkflow: (
                settings: AppSettings,
                file: string,
                newName: string
            ) => Promise<{ ok: boolean; file?: string; message?: string }>;
            deleteWorkflow: (
                settings: AppSettings,
                file: string
            ) => Promise<{ ok: boolean; trashed?: boolean; message?: string }>;
            createWorkflowCategory: (
                settings: AppSettings,
                category: string
            ) => Promise<{ ok: boolean; message?: string }>;
            exportWorkflowApi: (
                settings: AppSettings,
                file: string,
                destDir?: string
            ) => Promise<{ ok: boolean; path?: string; loose?: number; message?: string }>;
            scanWorkflowPlugins: (
                settings: AppSettings,
                file: string
            ) => Promise<{
                ok: boolean;
                used?: string[];
                missing?: string[];
                unknown?: boolean;
                message?: string;
            }>;
            scanModelDuplicates: (settings: AppSettings) => Promise<{
                ok: boolean;
                canceled?: boolean;
                scanned?: number;
                hashed?: number;
                groups?: Array<{ hash: string; size: number; files: string[] }>;
                dirs?: string[];
                message?: string;
            }>;
            cancelModelDuplicates: () => Promise<{ ok: boolean }>;
            deleteModelDuplicates: (
                files: string[]
            ) => Promise<{ ok: boolean; deleted: number; failed: number }>;
            searchModelMeta: (name: string) => Promise<{
                ok: boolean;
                message?: string;
                results: Record<string, unknown[]>;
                errors: Record<string, string>;
            }>;
            getCivitaiDetail: (modelId: string) => Promise<{
                ok: boolean;
                message?: string;
                versions: Array<{
                    name: string;
                    trainedWords: string[];
                    files: Array<{ name: string; size: number; sha256: string; type: string }>;
                    preview: string;
                }>;
            }>;
            saveModelMeta: (
                modelFile: string,
                meta: Record<string, unknown>
            ) => Promise<{ ok: boolean; path?: string; message?: string }>;
            kernelUpgradeInPlace: (
                settings: AppSettings,
                ref: string
            ) => Promise<{
                ok: boolean;
                message?: string;
                phase?: string;
                oldCommit?: string;
                manifest?: string;
                rollback?: { attempted: boolean; gitOk: boolean; pipOk: boolean; note: string };
            }>;
            kernelUpgradeCancel: () => Promise<{ ok: boolean }>;
            kernelSyncSource: (
                settings: AppSettings,
                ref: string
            ) => Promise<{ ok: boolean; copied?: number; skipped?: number; message?: string; code?: string }>;
            frontendVersions: (
                settings: AppSettings
            ) => Promise<{ ok: boolean; versions?: string[]; message?: string }>;
            frontendHistory: () => Promise<{ ok: boolean; history?: string[] }>;
            frontendHistoryPush: (
                version: string
            ) => Promise<{ ok: boolean; history?: string[]; message?: string }>;
            onHotkeyStartStop: (callback: () => void) => () => void;
        };
    }
}

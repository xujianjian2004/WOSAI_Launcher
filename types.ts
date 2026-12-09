export enum RunMode {
  GPU = 'GPU',
  CPU = 'CPU'
}

export enum AppStatus {
  STOPPED = 'STOPPED',
  STARTING = 'STARTING',
  RUNNING = 'RUNNING',
  STOPPING = 'STOPPING'
}

export interface LogEntry {
  id: number;
  timestamp: string;
  message: string;
  type: 'info' | 'error' | 'system';
}

export interface VersionInfo {
  id: string;        // Short hash or tag
  fullId: string;    // Full hash
  message: string;   // Commit message or release notes
  date: string;
  type: 'stable' | 'dev';
}

export interface AppSettings {
  comfyDir?: string;   // Empty = auto-detect the ComfyUI install root
  pythonPath: string;  // Empty = use the detected environment's Python
  gitPath: string;     // Empty = use bundled/system Git
  customArgs: string;
  useGitHubProxy: boolean; // Deprecated, keep for migration

  // Network Settings
  useGithubMirror: boolean;
  githubMirrorUrl: string;

  usePypiMirror: boolean;
  pypiMirrorUrl: string;

  useHfMirror: boolean;
  hfMirrorUrl: string;
  modelsPath?: string;  // Shared models directory path
  psPluginPath?: string; // Legacy value retained for compatibility; unused by the WOSAI-ComfyUI plugin.
}

// A custom node installed in ComfyUI/custom_nodes
export interface CustomNodeInfo {
  name: string;
  dirName: string;
  enabled: boolean;
  isGit: boolean;
  remote: string;
  branch: string;
  hash: string;
  date: string;
  message: string;
  hasRequirements: boolean;
}

export interface CustomNodeListResult {
  ok: boolean;
  code?: string;
  message?: string;
  dir: string;
  items: CustomNodeInfo[];
}

export interface ExtensionAction {
  ok: boolean;
  code?: string;
  message?: string;
  name?: string;
  dirName?: string;
  hash?: string;
  changed?: boolean;
  dependenciesInstalled?: boolean;
  trashPath?: string;
}

export interface RegistryExtension {
  id: string;
  name: string;
  description: string;
  repository: string;
  version: string;
  downloads: number;
  stars: number;
}

export interface RegistryResult {
  ok: boolean;
  code?: string;
  message?: string;
  total: number;
  totalPages: number;
  page: number;
  items: RegistryExtension[];
}

export interface CustomNodeRefs {
  ok: boolean;
  code?: string;
  message?: string;
  tags: string[];
  current: string;
}

export type TabView = 'dashboard' | 'console' | 'versions' | 'maintenance' | 'appearance' | 'settings' | 'resources' | 'about';

export interface EnvPackage {
  name: string;
  version: string;
  editable?: boolean;
}

export interface EnvPackagesResult {
  ok: boolean;
  code?: string;
  message?: string;
  python?: string;
  pythonVersion?: string;
  source?: string;
  packages: EnvPackage[];
}

export interface EnvTaskEvent {
  taskId: string;
  type: 'start' | 'log' | 'done';
  label?: string;
  line?: string;
  ok?: boolean;
  code?: string;
  conflicts?: number;
}

export interface EnvActionResult {
  ok: boolean;
  code?: string;
  taskId?: string;
  message?: string;
  output?: string;
  conflicts?: string[];
  path?: string;
}

export type BackupMode = 'backup' | 'restore' | 'migrate';

export interface BackupCheck {
  ok: boolean;
  code?: string;
  envRoot?: string;
  envName?: string;
  bytes?: number;
  files?: number;
  free?: number;
}

export interface BackupRunResult {
  ok: boolean;
  code?: string;
  copied?: number;
  bytes?: number;
  seconds?: number;
  target?: string;
  safetyPath?: string;
}

export interface BackupTaskEvent {
  type: 'scan-start' | 'scan' | 'scan-done' | 'stage' | 'progress' | 'log' | 'done';
  stage?: string;
  label?: string;
  files?: number;
  bytes?: number;
  copied?: number;
  totalFiles?: number;
  ok?: boolean;
  code?: string;
  seconds?: number;
  line?: string;
}

export interface BackupHistoryItem {
  at: string;
  mode: BackupMode;
  target: string;
  bytes: number;
  files: number;
  seconds: number;
  safetyPath?: string;
}

export interface DependencyIssue {
  name: string;
  spec: string;
}

export interface DependencyReport {
  ok: boolean;
  code?: string;
  message?: string;
  installed?: number;
  checked?: number;
  missingNodes?: number;
  uniqueSpecs?: string[];
  nodes: { name: string; dirName: string; required: number; missing: DependencyIssue[] }[];
}

export interface HardwareTile {
  name: string;
  ghz: number;
  percent: number | null;
}

export interface HardwareMemory {
  used: number;
  total: number;
  percent: number;
}

export interface HardwareDisk {
  path: string;
  used: number;
  total: number;
  percent: number;
}

export interface HardwareGpu {
  name: string;
  shortName: string;
  used: number;
  total: number;
  percent: number;
  temperature: number | null;
  power: number | null;
  driver: string;
}

export interface HardwareStats {
  ok: boolean;
  message?: string;
  at?: string;
  cpu?: HardwareTile;
  memory?: HardwareMemory;
  disk?: HardwareDisk | null;
  gpu?: HardwareGpu | null;
  pytorch?: { reserved: number; total: number } | null;
  runtime?: {
    python: string | null;
    torch: string | null;
    cuda: string | null;
    cudnn: string | null;
    transformers: string | null;
    comfy: string | null;
    git: string | null;
  } | null;
}

export interface EnvironmentInfo {
  comfyDir: string;
  layout: 'desktop' | 'portable' | 'huishi' | 'unknown';
  python: string;
  pythonSource: string;
  git: string;
  gitSource: string;
  venv: string;
}

export interface PSBridgeProgress {
  stage: 'checking' | 'resolving' | 'downloading' | 'extracting' | 'dependencies' | 'validating' | 'installing' | 'complete' | 'failed';
  percent?: number;
}

export interface PSBridgeResult {
  success: boolean;
  code: string;
  message?: string;
  version?: string;
  commit?: string;
  restartRequired?: boolean;
  backupPath?: string;
  retainedPath?: string;
}

export interface PSBridgeStatus {
  state: 'notInstalled' | 'installed' | 'blocked' | 'busy';
  code: string;
  canUpdate: boolean;
  installPath: string;
  repositoryUrl: string;
  version?: string;
  commit?: string;
  /** The folder came from git/ComfyUI-Manager, not from the launcher. */
  externalInstall?: boolean;
  externalVersion?: string | null;
  message?: string;
  progress?: PSBridgeProgress;
  lastResult?: PSBridgeResult;
}

// Define the interface for the Electron API exposed via contextBridge
declare global {
  interface Window {
    electronAPI: {
      startComfy: (settings: AppSettings, mode: RunMode) => Promise<void>;
      stopComfy: () => Promise<void>;
      openTerminal: (settings: AppSettings) => Promise<void>;
      openDirectory: (relativePath: string) => Promise<void>;
      gitCommand: (command: string, settings: AppSettings) => Promise<string>;
      openUrl: (url: string) => Promise<void>;
      selectDirectory: () => Promise<string | null>;
      selectFile: (filters?: { name: string; extensions: string[] }[]) => Promise<string | null>;
      exportLogs: (payload: { content: string, fileName?: string }) => Promise<{ success: boolean, canceled: boolean, filePath?: string, error?: string }>;
      createModelSymlink: (sourcePath: string) => Promise<{ success: boolean; message: string; error?: string }>;
      loadSettings: () => Promise<AppSettings | null>;
      /** Mirror the palette's page colour into the window chrome. */
      setWindowBackground: (background: string) => Promise<boolean>;
      /** Copy plain text through Electron, which also works from file://. */
      copyText: (text: string) => Promise<boolean>;
      saveSettings: (settings: AppSettings) => Promise<boolean>;
      getEnvironmentInfo: (settings: AppSettings) => Promise<EnvironmentInfo>;
      getHardwareStats: () => Promise<HardwareStats>;
      getEnvPackages: (settings: AppSettings) => Promise<EnvPackagesResult>;
      getEnvVersions: (settings: AppSettings, name: string) => Promise<{ ok: boolean; code?: string; versions: string[]; source?: string }>;
      installEnvPackage: (settings: AppSettings, payload: { spec: string; upgrade?: boolean }) => Promise<EnvActionResult>;
      installEnvWheel: (settings: AppSettings, payload: { path: string }) => Promise<EnvActionResult>;
      installEnvSource: (settings: AppSettings, payload: { dir: string }) => Promise<EnvActionResult>;
      uninstallEnvPackage: (settings: AppSettings, payload: { name: string }) => Promise<EnvActionResult>;
      checkEnvConflicts: (settings: AppSettings) => Promise<EnvActionResult>;
      exportEnvRequirements: (settings: AppSettings) => Promise<EnvActionResult>;
      importEnvRequirements: (settings: AppSettings) => Promise<EnvActionResult>;
      cancelEnvTask: () => Promise<{ ok: boolean; code?: string }>;
      onEnvTask: (callback: (event: EnvTaskEvent) => void) => () => void;
      backupPrecheck: (settings: AppSettings, payload: { target?: string }) => Promise<BackupCheck>;
      getDepsReport: (settings: AppSettings) => Promise<DependencyReport>;
      installEnvSpecs: (settings: AppSettings, payload: { specs: string[] }) => Promise<EnvActionResult>;
      getBackupHistory: () => Promise<{ ok: boolean; items: BackupHistoryItem[] }>;
      clearBackupHistory: () => Promise<{ ok: boolean }>;
      revealPath: (target: string) => Promise<{ ok: boolean; code?: string; message?: string }>;
      runBackup: (settings: AppSettings, payload: { mode: BackupMode; target: string; safetyBackup: boolean }) => Promise<BackupRunResult>;
      cancelBackup: () => Promise<{ ok: boolean; code?: string }>;
      onBackupTask: (callback: (event: BackupTaskEvent) => void) => () => void;
      testMirrors: (urls: string[]) => Promise<{ ok: boolean; message?: string; latency: Record<string, number | null> }>;
      getLauncherVersion: () => Promise<{ version: string; buildDate: string }>;
      onLog: (callback: (event: any, log: { message: string, type: 'info' | 'error' | 'system' }) => void) => void;
      removeLogListener: (callback: (event: any, log: { message: string, type: 'info' | 'error' | 'system' }) => void) => void;
      onComfyStatus: (callback: (status: { phase: 'starting' | 'running' | 'stopping' | 'stopped' | 'crashed', code?: number | null }) => void) => () => void;
      // Sync the dependencies of the freshly checked-out version
      runUpdateScript: () => Promise<{ success: boolean, message?: string }>;
      // WOSAI-ComfyUI plugin installation
      getPSBridgeStatus: () => Promise<PSBridgeStatus>;
      updatePSBridge: () => Promise<PSBridgeResult>;
      openPSBridgeDirectory: () => Promise<{ success: boolean; message?: string }>;
      onPSBridgeProgress: (callback: (progress: PSBridgeProgress) => void) => () => void;

      // Custom node (extension) management
      listCustomNodes: (settings: AppSettings) => Promise<CustomNodeListResult>;
      setCustomNodeEnabled: (settings: AppSettings, dirName: string, enabled: boolean) => Promise<ExtensionAction>;
      uninstallCustomNode: (settings: AppSettings, dirName: string) => Promise<ExtensionAction>;
      installCustomNode: (settings: AppSettings, url: string) => Promise<ExtensionAction>;
      getExtensionInstallStatus: () => Promise<{ ok: boolean; busy: boolean; progress: { url: string; stage: string; percent: number } | null }>;
      onExtensionInstallProgress: (callback: (progress: { url: string; stage: 'clone' | 'deps' | 'done'; percent: number }) => void) => () => void;
      updateCustomNode: (settings: AppSettings, dirName: string) => Promise<ExtensionAction>;
      updateAllCustomNodes: (settings: AppSettings, dirNames: string[]) => Promise<{ ok: boolean; code?: string; message?: string; updated?: string[]; failed?: { dirName: string; code: string; message: string }[] }>;
      checkCustomNodeUpdates: (settings: AppSettings, items: { dirName: string; hash: string; branch: string; isGit: boolean }[]) => Promise<{ ok: boolean; code?: string; message?: string; updates: Record<string, { status: 'behind' | 'current' | 'unknown'; remoteHash: string }> }>;
      getCustomNodeRefs: (settings: AppSettings, dirName: string) => Promise<CustomNodeRefs>;
      checkoutCustomNode: (settings: AppSettings, dirName: string, ref: string) => Promise<ExtensionAction>;
      searchExtensions: (query: string, page: number) => Promise<RegistryResult>;

      // Window controls
      minimizeWindow: () => Promise<void>;
      maximizeWindow: () => Promise<void>;
      closeWindow: () => Promise<void>;
      windowCloseAction: (payload: { action: 'quit' | 'tray' | 'cancel'; remember: boolean }) => Promise<boolean>;
      onCloseRequested: (callback: () => void) => () => void;
    }
  }
}

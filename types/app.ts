// Core app models: settings, managed environments, extensions, workflows.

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
    id: string; // Short hash or tag
    fullId: string; // Full hash
    message: string; // Commit message or release notes
    date: string;
    type: 'stable' | 'dev';
}

export interface AppSettings {
    comfyDir?: string; // Empty = auto-detect the ComfyUI install root
    pythonPath: string; // Empty = use the detected environment's Python
    gitPath: string; // Empty = use bundled/system Git
    customArgs: string;
    // Structured launch preset (settings panel, P1-4/5). null/absent = all default.
    launchPreset?: import('../services/launchPreset').LaunchPreset | null;
    useGitHubProxy: boolean; // Deprecated, keep for migration

    // Network Settings
    useGithubMirror: boolean;
    githubMirrorUrl: string;
    githubToken?: string; // raises the API rate limit; sent as Authorization only to api.github.com

    usePypiMirror: boolean;
    pypiMirrorUrl: string;

    useHfMirror: boolean;
    hfMirrorUrl: string;
    modelsPath?: string; // Shared models directory path
    wosaiPluginPath?: string; // Legacy value retained for compatibility; unused by the WOSAI-ComfyUI plugin.
    modelLibraries?: ModelLibrary[]; // External model libraries written into extra_model_paths.yaml

    // General HTTP(S) forward proxy (local Clash / v2ray mixed port)
    useProxy?: boolean;
    proxyUrl?: string;

    // Global hotkeys (Electron accelerators, e.g. 'Ctrl+Alt+W'); empty = unset
    hotkeyToggleWindow?: string;
    hotkeyStartStop?: string;

    // Multi-environment: the active entry owns the paths; top-level fields are derived.
    environments?: Environment[];
    activeEnvId?: string;

    // Auto-checkpoint a logical environment snapshot (commits + pip set) before
    // any custom-node / kernel update, so a bad update is one click from rollback.
    snapshotBeforeUpdate?: boolean;

    // Before a snapshot RESTORE, take a full file-level robocopy backup of the
    // env so a botched rollback (or a wrong snapshot choice) is still recoverable.
    restoreSafetyBackup?: boolean;
}

// A managed ComfyUI install. The active one is authoritative for the paths.
export interface Environment {
    id: string;
    name: string;
    comfyDir: string;
    pythonPath: string;
    gitPath: string;
}

// A logical environment snapshot (env-snapshot.cjs): recorded commit set + pip
// freeze, restorable to roll back a bad update without a full file backup.
export interface SnapshotNode {
    name: string;
    enabled: boolean;
    url: string;
    commit: string;
}

export interface EnvironmentSnapshot {
    version: number;
    created: string;
    note?: string;
    source: 'manual' | 'before-update';
    core: { commit: string; branch: string };
    nodes: SnapshotNode[];
    packages: string[];
}

export interface SnapshotEntry {
    file: string;
    error: string;
    created: string;
    source: string;
    note: string;
    core: { commit: string; branch: string };
    nodeCount: number;
    packageCount: number;
}

export interface SnapshotRestoreReport {
    core: string;
    nodes: Array<{ name: string; checkout: string; toggle: string }>;
    missing: string[];
    packages: string;
    safetyPath?: string;
}

export interface EnvironmentSummary extends Environment {
    active: boolean;
    installed: boolean;
}

// An external model library that feeds ComfyUI's extra_model_paths.yaml.
export interface ModelLibrary {
    id: string;
    name: string;
    basePath: string;
    enabled: boolean;
    // ComfyUI category -> folder path relative to basePath (trailing slash).
    mapping: Record<string, string>;
}

// A dashboard quick-entry directory resolved by the main process
// (ComfyUI Desktop shared dirs first, then the local ComfyUI defaults).
export interface QuickDirectory {
    key: 'rootDir' | 'customNodes' | 'inputDir' | 'outputDir' | 'workflowDir' | 'modelsDir';
    path: string;
    hint: string;
    source: 'root' | 'local' | 'shared' | 'desktop-settings';
    exists: boolean;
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

/** Streaming progress for custom-node updates, mirrored in the background dock. */
export interface ExtensionUpdateProgress {
    taskId: string;
    mode: 'single' | 'batch';
    dirName: string;
    stage: 'prepare' | 'git' | 'deps' | 'done' | 'failed';
    percent: number;
    index?: number;
    total?: number;
    ok?: boolean;
    message?: string;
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

export type TabView =
    | 'dashboard'
    | 'console'
    | 'versions'
    | 'maintenance'
    | 'appearance'
    | 'settings'
    | 'resources'
    | 'workflows'
    | 'about';

/** Transient feedback toast shown by the app shell (dismisses itself). */
export interface Notice {
    text: string;
    tone: 'info' | 'error' | 'success';
}

export interface WorkflowItem {
    name: string;
    file: string;
    category: string;
    kind: 'json' | 'png';
    size: number;
    mtime: number;
}

/** The persisted window-material choice ('auto' resolves to the liquid look). */
export type WindowMaterialChoice = 'auto' | 'none' | 'mica' | 'acrylic' | 'liquid';

/** Resolved material truth from main: choice × OS gates × render guard. */
export interface WindowMaterialInfo {
    requested: WindowMaterialChoice;
    /** Chrome veil opacity 0–100 (mapped per polarity to --mat-chrome-alpha). */
    strength: number;
    /** The DWM material actually applied behind the web content. */
    resolved: 'none' | 'mica' | 'acrylic';
    /** 'liquid' asks the renderer to layer the Apple-style specular body. */
    style: 'plain' | 'liquid';
    /** Whether DWM actually paints a backdrop right now (drives .native-material). */
    active: boolean;
    reason: 'ok' | 'off' | 'not-windows' | 'old-windows' | 'transparency-off' | 'render-safe' | 'api-error';
}

/** Serializable task card mirrored to the always-on-top desktop float window. */
export interface FloatWindowTask {
    id: string;
    kind: string;
    label: string;
    labelKey?: string;
    labelVars?: Record<string, string | number>;
    percent: number | null;
    detail?: string;
    state: 'running' | 'done' | 'failed';
    startedAt: number;
}

/** ComfyUI lifecycle snapshot mirrored to the float window. */
export interface FloatWindowComfyStatus {
    phase: string;
    port?: number;
    code?: number | null;
    adopted?: boolean;
    pid?: number;
}

/** State returned by the main process when the float window mounts. */
export interface FloatWindowSnapshot {
    enabled: boolean;
    tasks: FloatWindowTask[];
    themeId: string;
    language: string;
    comfyStatus: FloatWindowComfyStatus | null;
}

/** Renderer → main → float window state relay. */
export interface FloatWindowSyncPayload {
    tasks?: FloatWindowTask[];
    themeId?: string;
    language?: string;
}

// Render guard, launcher self-update, remote announcements and PSBridge.

// ── Render guard (GPU crash recovery) ───────────────────────────────────────
export type RenderMode = 'auto' | 'compat' | 'safe';

export interface RenderGuardInfo {
    mode: RenderMode;
    safeUi: boolean;
    escalated: boolean;
    escalatedFrom: RenderMode | null;
    threshold: number;
}

export interface RenderGuardState {
    phase?: 'running' | 'clean' | 'crashed';
    mode?: RenderMode;
    lastReason?: string;
    cleanCount?: number;
    sinceMode?: RenderMode;
    updatedAt?: string;
}

// ── Launcher self-update ────────────────────────────────────────────────────
export interface UpdateCheckResult {
    ok: boolean;
    code?: string;
    message?: string;
    current?: string;
    latest?: string;
    hasUpdate?: boolean;
    channel?: string;
    release?: { version: string; notes: string; publishedAt: string };
    asset?: { name: string; url: string; size: number; sha256: string } | null;
}

export interface UpdateProgressEvent {
    type: 'download';
    received?: number;
    total?: number;
    percent?: number;
}

// ── Remote announcements ────────────────────────────────────────────────────
export interface AnnouncementItem {
    id: string;
    title: string;
    body: string;
    url: string;
    date: string;
    level: 'info' | 'warning' | 'critical';
}

export interface PSBridgeProgress {
    stage:
        | 'checking'
        | 'resolving'
        | 'downloading'
        | 'extracting'
        | 'dependencies'
        | 'validating'
        | 'installing'
        | 'complete'
        | 'failed';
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

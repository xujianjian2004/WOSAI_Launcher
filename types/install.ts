// ComfyUI from-scratch install wizard and package manifest declarative update.

// ── ComfyUI from-scratch install wizard ─────────────────────────────────────
export interface InstallState {
    ok: boolean;
    code?: string;
    message?: string;
    installed: boolean;
    comfyDir: string;
    layout?: 'desktop' | 'portable' | 'huishi' | 'unknown';
}

export interface InstallPreflight {
    ok: boolean;
    code?: string;
    message?: string;
    state?: 'fresh' | 'empty';
    targetDir?: string;
    entries?: string[];
}

export interface InstallProgress {
    phase: 'preflight' | 'clone' | 'venv' | 'deps' | 'finalize';
    percent: number;
    message?: string;
}

export interface InstallResult {
    ok: boolean;
    code?: string;
    message?: string;
    cancelled?: boolean;
    persisted?: boolean;
    comfyDir?: string;
    pythonPath?: string;
}

// ── Package manifest declarative update ─────────────────────────────────────
export type ManifestItemStatus = 'satisfied' | 'to_apply' | 'manual_required' | 'not_applicable';

export interface ManifestDiffItem {
    id: string;
    kind: 'core' | 'plugin' | 'model' | 'dependency';
    title: string;
    status: ManifestItemStatus;
    reason?: string;
    detail?: string;
    packages?: string[];
}

export interface PackagePreview {
    ok: boolean;
    code?: string;
    message?: string;
    manifest?: { id: string; name: string; version: number };
    integrity?: { declared: string | null; verified: boolean };
    results?: ManifestDiffItem[];
    summary?: { satisfied: number; toApply: number; manualRequired: number; notApplicable: number };
}

export interface PackageProgressEvent {
    type: 'item' | 'done';
    id?: string;
    title?: string;
    done?: number;
    total?: number;
    message?: string;
    /** Present on `done`: how many items failed to apply (partial success). */
    failed?: number;
}

export interface PackageApplyReport {
    ok: boolean;
    code?: string;
    message?: string;
    started?: boolean;
    total?: number;
    succeeded?: number;
    failed?: number;
    skipped?: number;
    manualRequired?: number;
    items?: { id: string; status: string; message?: string; reason?: string; detail?: string }[];
}

// Python environment packages, backups, dependency checks and hardware telemetry.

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
    /** Mirror this task in the background dock; quick in-page checks set false. */
    dock?: boolean;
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
    /** Fitted module model(s), e.g. "A-DATA AX5U6400C3232G-DB500G ×2". */
    model?: string | null;
    /** Verbose one-line spec for tooltips / the copy report. */
    modelDetail?: string | null;
}

export interface HardwareDisk {
    path: string;
    used: number;
    free?: number;
    total: number;
    percent: number;
    /** Physical media reported by CIM; null when the probe had no answer. */
    mediaType?: 'ssd' | 'hdd' | 'removable' | null;
    /** Bus the drive sits on (NVMe, SATA, USB…), for the tooltip. */
    busType?: string | null;
    /** Drive model/friendly name, for the tooltip and copy report. */
    model?: string | null;
}

export interface HardwareGpu {
    name: string;
    shortName: string;
    /** Adapter vendor; nvidia rows come from nvidia-smi, others from CIM. */
    vendor?: 'nvidia' | 'amd' | 'intel' | 'other';
    /** Null for CIM-only adapters (AMD / Intel): Windows exposes no live counters. */
    used: number | null;
    total: number | null;
    percent: number | null;
    temperature: number | null;
    power: number | null;
    driver: string;
    /** True when usage/temperature/power come from nvidia-smi. */
    live?: boolean;
}

export interface HardwareStats {
    ok: boolean;
    message?: string;
    at?: string;
    cpu?: HardwareTile;
    memory?: HardwareMemory;
    disk?: HardwareDisk | null;
    /** Every mountable drive, letter order (the 磁盘 tile lists them all). */
    disks?: HardwareDisk[];
    /** Primary GPU (first entry of gpus), kept for simple consumers. */
    gpu?: HardwareGpu | null;
    /** Every installed GPU: all NVIDIA cards plus AMD / Intel adapters. */
    gpus?: HardwareGpu[];
    pytorch?: {
        reserved: number;
        total: number;
        /** Per-device PyTorch reservations, indexed by CUDA device id. */
        devices?: Array<{ index: number; reserved: number; total: number }>;
    } | null;
    runtime?: {
        python: string | null;
        torch: string | null;
        cuda: string | null;
        cudnn: string | null;
        transformers: string | null;
        comfy: string | null;
        comfyAt?: string | null;
        kernel?: string | null;
        frontend?: string | null;
        ffmpeg?: string | null;
        packages?: Record<string, string>;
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

/**
 * Structured launch presets (P1-4/5, the ST-Launcher inference-preset panel).
 *
 * The renderer owns the option TABLE (flag text per button, i18n keys); the
 * main process owns the SPAWN mapping in electron/launch-args.cjs. The two
 * flag sets are kept identical by scripts/launch-preset-sync.test.cjs, which
 * extracts and compares them from both source files.
 */

export interface LaunchPreset {
    vram: string;
    attn: string;
    prec: string;
    vae: string;
    alloc: string;
    previewMethod: string;
    cudaDevice: string;
    listen: string;
    fast: boolean;
    noSmartMemory: boolean;
    deterministic: boolean;
    channelsLast: boolean;
    disableAllCustomNodes: boolean;
    disableApiNodes: boolean;
    cors: boolean;
    offline: boolean;
    env: string;
}

export const EMPTY_PRESET: LaunchPreset = {
    vram: '',
    attn: '',
    prec: '',
    vae: '',
    alloc: '',
    previewMethod: '',
    cudaDevice: '',
    listen: '',
    fast: false,
    noSmartMemory: false,
    deterministic: false,
    channelsLast: false,
    disableAllCustomNodes: false,
    disableApiNodes: false,
    cors: false,
    offline: false,
    env: ''
};

export interface PresetOption {
    /** Full flag text appended to argv ('' = pass nothing, the default). */
    v: string;
    labelKey: string;
    /** pip distribution the option needs; greyed as 未装 when the manifest misses it. */
    pkg?: string;
}

export interface EnumGroup {
    key: 'vram' | 'attn' | 'prec' | 'vae' | 'alloc' | 'previewMethod' | 'cudaDevice' | 'listen';
    labelKey: string;
    options: PresetOption[];
}

/** Row order here = ENUM_KEYS order in electron/launch-args.cjs = argv order. */
export const ENUM_GROUPS: EnumGroup[] = [
    {
        key: 'vram',
        labelKey: 'settings.lpVram',
        options: [
            { v: '', labelKey: 'settings.lpAuto' },
            { v: '--gpu-only', labelKey: 'settings.lpGpuOnly' },
            { v: '--normalvram', labelKey: 'settings.lpVramNormal' },
            { v: '--lowvram', labelKey: 'settings.lpVramLow' },
            { v: '--novram', labelKey: 'settings.lpVramVeryLow' }
        ]
    },
    {
        key: 'attn',
        labelKey: 'settings.lpAttn',
        options: [
            { v: '', labelKey: 'settings.lpAuto' },
            { v: '--use-sdpa-attention', labelKey: 'settings.lpSdpa' },
            { v: '--use-flash-attention', labelKey: 'settings.lpFlash', pkg: 'flash-attn' },
            { v: '--use-sage-attention', labelKey: 'settings.lpSage', pkg: 'sageattention' },
            { v: '--use-split-cross-attention', labelKey: 'settings.lpSplit' },
            { v: '--use-quad-cross-attention', labelKey: 'settings.lpQuad' }
        ]
    },
    {
        key: 'prec',
        labelKey: 'settings.lpPrec',
        options: [
            { v: '', labelKey: 'settings.lpAuto' },
            { v: '--force-fp16', labelKey: 'settings.lpForceFp16' },
            { v: '--fp8_e4m3fn-unet', labelKey: 'settings.lpFp8E4M3' },
            { v: '--fp8_e5m2-unet', labelKey: 'settings.lpFp8E5M2' }
        ]
    },
    {
        key: 'vae',
        labelKey: 'settings.lpVae',
        options: [
            { v: '', labelKey: 'settings.lpAuto' },
            { v: '--fp16-vae', labelKey: 'settings.lpVaeFp16' },
            { v: '--bf16-vae', labelKey: 'settings.lpVaeBf16' },
            { v: '--fp8_e4m3fn-vae', labelKey: 'settings.lpVaeFp8' }
        ]
    },
    {
        key: 'alloc',
        labelKey: 'settings.lpAlloc',
        options: [
            { v: '', labelKey: 'settings.lpAuto' },
            { v: '--cuda-malloc', labelKey: 'settings.lpAllocCuda' },
            { v: '--disable-cuda-malloc', labelKey: 'settings.lpAllocDisable' }
        ]
    },
    {
        key: 'previewMethod',
        labelKey: 'settings.lpPreview',
        options: [
            { v: '', labelKey: 'settings.lpAuto' },
            { v: '--preview-method auto', labelKey: 'settings.lpPreviewAuto' },
            { v: '--preview-method taesd', labelKey: 'settings.lpPreviewTaesd' },
            { v: '--preview-method latent2rgb', labelKey: 'settings.lpPreviewLatent' },
            { v: '--preview-method none', labelKey: 'settings.lpPreviewNone' }
        ]
    },
    {
        key: 'cudaDevice',
        labelKey: 'settings.lpDevice',
        options: [
            { v: '', labelKey: 'settings.lpAuto' },
            { v: '--cuda-device 0', labelKey: 'settings.lpGpu0' },
            { v: '--cuda-device 1', labelKey: 'settings.lpGpu1' }
        ]
    },
    {
        key: 'listen',
        labelKey: 'settings.lpListen',
        options: [
            { v: '', labelKey: 'settings.lpListenLocal' },
            { v: '--listen 0.0.0.0', labelKey: 'settings.lpListenLan' }
        ]
    }
];

export interface FlagGroup {
    key:
        | 'fast'
        | 'noSmartMemory'
        | 'deterministic'
        | 'channelsLast'
        | 'disableAllCustomNodes'
        | 'disableApiNodes'
        | 'cors'
        | 'offline';
    labelKey: string;
    descKey?: string;
    /** Flag text for the preview ('' for env-side switches). */
    flag: string;
}

/** Key order here = FLAG_KEYS order in electron/launch-args.cjs. */
export const FLAG_GROUPS: FlagGroup[] = [
    { key: 'fast', labelKey: 'settings.lpFast', descKey: 'settings.lpFastDesc', flag: '--fast' },
    {
        key: 'noSmartMemory',
        labelKey: 'settings.lpSmartMem',
        descKey: 'settings.lpSmartMemDesc',
        flag: '--no-smart-memory'
    },
    {
        key: 'deterministic',
        labelKey: 'settings.lpDeterministic',
        descKey: 'settings.lpDeterministicDesc',
        flag: '--deterministic'
    },
    {
        key: 'channelsLast',
        labelKey: 'settings.lpChannelsLast',
        descKey: 'settings.lpChannelsLastDesc',
        flag: '--channels-last'
    },
    {
        key: 'disableAllCustomNodes',
        labelKey: 'settings.lpDisableNodes',
        descKey: 'settings.lpDisableNodesDesc',
        flag: '--disable-all-custom-nodes'
    },
    { key: 'disableApiNodes', labelKey: 'settings.lpDisableApi', flag: '--disable-api-nodes' },
    { key: 'cors', labelKey: 'settings.lpCors', descKey: 'settings.lpCorsDesc', flag: '--enable-cors *' },
    { key: 'offline', labelKey: 'settings.lpOffline', descKey: 'settings.lpOfflineDesc', flag: '' }
];

/**
 * Live argv preview: same order as the spawn path (base → enums → flags →
 * customArgs last, so hand-written flags win). Port governance is applied at
 * spawn time and intentionally not previewed here.
 */
export const previewCommand = (preset: LaunchPreset, customArgs: string): string => {
    const parts = ['python -s ComfyUI/main.py --windows-standalone-build'];
    for (const group of ENUM_GROUPS) {
        const value = String((preset as unknown as Record<string, unknown>)[group.key] || '').trim();
        if (value) parts.push(...value.split(/\s+/));
    }
    for (const flag of FLAG_GROUPS) {
        if ((preset as unknown as Record<string, unknown>)[flag.key] && flag.flag)
            parts.push(...flag.flag.split(/\s+/));
    }
    const custom = String(customArgs || '').trim();
    if (custom) parts.push(...custom.split(/\s+/));
    return parts.join(' ');
};

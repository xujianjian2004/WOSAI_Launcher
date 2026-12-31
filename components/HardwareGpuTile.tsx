import React from 'react';
import { Gpu } from 'lucide-react';
import { HardwareGpu, HardwareStats } from '../types';
import { useTranslation } from '../i18n';
import { gb } from './HardwareTile';

interface HardwareGpuTileProps {
    gpus: HardwareGpu[];
    pytorch?: HardwareStats['pytorch'];
    /** First poll has not answered yet: show a probing hint, not "no GPU". */
    loading?: boolean;
}

interface GpuCardProps {
    gpu: HardwareGpu;
    pytorch?: { reserved: number; total: number } | null;
}

const VENDOR_LABELS: Record<string, string> = {
    nvidia: 'NVIDIA',
    amd: 'AMD',
    intel: 'Intel'
};

/**
 * One GPU card: name, live VRAM breakdown bar when nvidia-smi reports usage,
 * and spec chips. AMD / Intel adapters come from CIM with static specs only
 * (no bar), so the same tile still shows every installed card.
 */
const GpuCard: React.FC<GpuCardProps> = ({ gpu, pytorch }) => {
    const { t } = useTranslation();
    const hasLive =
        typeof gpu.percent === 'number' &&
        typeof gpu.used === 'number' &&
        typeof gpu.total === 'number' &&
        gpu.total > 0;
    const used = gpu.used ?? 0;
    const total = gpu.total ?? 0;
    const reserved = hasLive ? Math.min(pytorch?.reserved || 0, used) : 0;
    const otherUsed = Math.max(used - reserved, 0);

    // Memory split the panel can actually explain: what PyTorch holds, what the
    // rest of the machine uses, and what is still free.
    const segments = (() => {
        if (!hasLive) return [];
        const free = Math.max(total - used, 0);
        return [
            { key: 'torch', bytes: reserved, className: 'bg-brand' },
            { key: 'other', bytes: otherUsed, className: 'bg-brand/55' },
            { key: 'free', bytes: free, className: 'bg-surface-hover' }
        ].filter((part) => part.bytes > 0);
    })();

    const vendor = gpu.vendor && gpu.vendor !== 'other' ? VENDOR_LABELS[gpu.vendor] || '' : '';

    return (
        <div className="h-full min-w-0 rounded-lg border border-line/60 bg-surface-page/50 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
                <Gpu size={12} className="shrink-0 text-ink-faint" />
                <span className="min-w-0 flex-1 truncate text-xs text-ink" title={gpu.name}>
                    {gpu.name}
                </span>
                {vendor && (
                    <span className="shrink-0 rounded-sm bg-surface-hover px-1 py-px text-[9px] font-semibold leading-none text-ink-muted">
                        {vendor}
                    </span>
                )}
            </div>
            {hasLive && (
                <>
                    <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-surface-hover">
                        {segments.map((part) => (
                            <div
                                key={part.key}
                                className={`h-full transition-[width] duration-500 ease-out ${part.className}`}
                                style={{ width: `${(part.bytes / (total || 1)) * 100}%` }}
                                title={`${t(`hardware.${part.key}`)}: ${gb(part.bytes)} GB`}
                            />
                        ))}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-muted">
                        {pytorch && (
                            <span className="flex items-center gap-1.5">
                                <span className="h-2 w-2 rounded-full bg-brand" />
                                {t('hardware.torch')}: {gb(pytorch.reserved)} GB
                            </span>
                        )}
                        <span className="flex items-center gap-1.5">
                            <span className="h-2 w-2 rounded-full bg-brand/55" />
                            {t('hardware.other')}: {gb(otherUsed)} GB
                        </span>
                        <span className="flex items-center gap-1.5">
                            <span className="h-2 w-2 rounded-full bg-surface-active" />
                            {t('hardware.free')}: {gb(Math.max(total - used, 0))} GB
                        </span>
                    </div>
                </>
            )}
            <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-ink-soft">
                {total > 0 && (
                    <span className="rounded-md bg-surface-card px-2 py-0.5">
                        {t('hardware.total')}: {gb(total)} GB
                    </span>
                )}
                {gpu.temperature !== null && (
                    <span className="rounded-md bg-surface-card px-2 py-0.5">
                        {t('hardware.temperature')}: {gpu.temperature.toFixed(1)} °C
                    </span>
                )}
                {gpu.power !== null && (
                    <span className="rounded-md bg-surface-card px-2 py-0.5">
                        {t('hardware.power')}: {gpu.power.toFixed(1)} W
                    </span>
                )}
                {gpu.driver && (
                    <span className="rounded-md bg-surface-card px-2 py-0.5">
                        {t('hardware.driver')}: {gpu.driver}
                    </span>
                )}
            </div>
        </div>
    );
};

/**
 * GPU detail moved into the metric grid: one card per installed GPU so
 * multi-GPU towers and eGPUs all appear, with NVIDIA live usage and
 * AMD / Intel static specs from CIM.
 */
export const HardwareGpuTile: React.FC<HardwareGpuTileProps> = ({ gpus, pytorch, loading = false }) => {
    const { t } = useTranslation();
    if (!gpus.length) {
        return (
            <div className="h-full min-w-0 rounded-lg border border-line/60 bg-surface-page/50 px-3 py-2">
                <div className="flex min-w-0 items-center gap-1.5">
                    <Gpu size={12} className="shrink-0 text-ink-faint" />
                    <span className="truncate text-xs text-ink">
                        {t(loading ? 'hardware.detectingGpu' : 'hardware.noGpu')}
                    </span>
                </div>
            </div>
        );
    }

    // PyTorch device ids are CUDA ordinals, so only live NVIDIA cards consume
    // one in order; fall back to the legacy top-level reservation for card 0.
    let cudaOrdinal = 0;
    return (
        <div className={`grid h-full min-w-0 gap-2 ${gpus.length > 1 ? 'sm:grid-cols-2' : ''}`}>
            {gpus.map((gpu, index) => {
                let device: { reserved: number; total: number } | null = null;
                if (gpu.vendor === 'nvidia' && gpu.live) {
                    const ordinal = cudaOrdinal++;
                    device =
                        pytorch?.devices?.find((entry) => entry.index === ordinal) ||
                        (ordinal === 0 && pytorch
                            ? { reserved: pytorch.reserved, total: pytorch.total }
                            : null);
                }
                return <GpuCard key={`${gpu.name}-${index}`} gpu={gpu} pytorch={device} />;
            })}
        </div>
    );
};

import React from 'react';

const GB = 1073741824;

export const gb = (bytes?: number | null) => (typeof bytes === 'number' ? (bytes / GB).toFixed(1) : '0.0');

/** Short badge label for a disk's physical media (empty when unknown). */
export const diskMediaLabel = (mediaType?: string | null) => {
    if (mediaType === 'ssd') return 'SSD';
    if (mediaType === 'hdd') return 'HDD';
    if (mediaType === 'removable') return 'USB';
    return '';
};

type Tone = 'brand' | 'cyan' | 'green' | 'amber' | 'neutral';

const TILE_TONE: Record<Tone, string> = {
    brand: 'border-brand/25 bg-brand/10',
    cyan: 'border-cyan-500/25 bg-cyan-500/10',
    green: 'border-green-500/25 bg-green-500/10',
    amber: 'border-amber-500/25 bg-amber-500/10',
    neutral: 'border-line/60 bg-surface-page/50'
};

const BAR_TONE: Record<Tone, string> = {
    brand: 'bg-brand',
    cyan: 'bg-cyan-500',
    green: 'bg-green-500',
    amber: 'bg-amber-500',
    neutral: 'bg-brand'
};

/** One metric tile: label, headline value, usage pair and an optional bar. */
export const Tile: React.FC<{
    label: string;
    icon?: React.ReactNode;
    value: string;
    sub?: string;
    /** Third, quietest line: hardware model / secondary identity. */
    meta?: string;
    metaTitle?: string;
    percent?: number | null;
    compact?: boolean;
    wrap?: boolean;
    tone?: Tone;
    mono?: boolean;
    /** 首次采样尚未返回：用弱化的“检测中…”占位，而不是显示“无法获取”。 */
    loading?: boolean;
}> = ({
    label,
    icon,
    value,
    sub,
    meta,
    metaTitle,
    percent,
    compact,
    wrap,
    tone = 'neutral',
    mono = false,
    loading = false
}) => (
    <div className={`min-w-0 rounded-lg border px-3 py-1.5 ${mono ? TILE_TONE.neutral : TILE_TONE[tone]}`}>
        <div className="mb-1 flex items-center gap-1 text-[11px] text-ink-muted" title={label}>
            {icon && <span className="shrink-0 text-ink-faint">{icon}</span>}
            <span className="truncate">{label}</span>
        </div>
        <div
            className={`mt-1 ${loading ? 'animate-pulse text-ink-faint' : 'text-ink-bright'} ${compact ? 'text-xs leading-4 font-medium' : 'text-lg leading-6 font-semibold'} ${wrap ? 'line-clamp-2 break-words' : 'truncate'}`}
            title={value}
        >
            {value}
        </div>
        {sub && <div className="mt-0.5 truncate text-[11px] text-ink-faint">{sub}</div>}
        {meta && (
            <div className="mt-0.5 truncate text-[10px] leading-3 text-ink-fainter" title={metaTitle || meta}>
                {meta}
            </div>
        )}
        {typeof percent === 'number' && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-hover/70">
                <div
                    className={`h-full rounded-full transition-[width] duration-500 ease-out ${mono ? 'bg-gray-500' : BAR_TONE[tone]}`}
                    style={{ width: `${Math.min(Math.max(percent, 0), 100)}%` }}
                />
            </div>
        )}
    </div>
);

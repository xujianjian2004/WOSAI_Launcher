import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Cpu, Gpu, HardDrive, MemoryStick, Package } from 'lucide-react';
import { HardwareStats } from '../types';
import { useTranslation } from '../i18n';

const GB = 1073741824;

const gb = (bytes?: number | null) => (typeof bytes === 'number' ? (bytes / GB).toFixed(1) : '0.0');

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
const Tile: React.FC<{
    label: string;
    icon?: React.ReactNode;
    value: string;
    sub?: string;
    percent?: number | null;
    compact?: boolean;
    wrap?: boolean;
    tone?: Tone;
    mono?: boolean;
}> = ({ label, icon, value, sub, percent, compact, wrap, tone = 'neutral', mono = false }) => (
    <div className={`min-w-0 rounded-lg border px-3 py-2 ${mono ? TILE_TONE.neutral : TILE_TONE[tone]}`}>
        <div className="mb-1.5 flex items-center gap-1 text-[11px] text-ink-muted" title={label}>
            {icon && <span className="shrink-0 text-ink-faint">{icon}</span>}
            <span className="truncate">{label}</span>
        </div>
        <div
            className={`mt-1 text-ink-bright ${compact ? 'text-xs leading-4 font-medium' : 'text-lg leading-6 font-semibold'} ${wrap ? 'line-clamp-2 break-words' : 'truncate'}`}
            title={value}
        >
            {value}
        </div>
        {sub && <div className="mt-0.5 truncate text-[11px] text-ink-faint">{sub}</div>}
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

const GAUGE_FILLED = '#F2542D';
const GAUGE_TRACK = 'rgba(148, 163, 184, 0.28)';

/**
 * Segmented radial gauge in the style of a tick speedometer: a fan of short
 * marks around an arc, the used portion tinted warm and the rest dimmed, with a
 * large value and a small label resting in the opening below.
 */
const RadialGauge: React.FC<{
    percent: number;
    caption: string;
    value?: string;
    size?: number;
}> = ({ percent, caption, value, size = 116 }) => {
    const safe = Number.isFinite(percent) ? Math.min(Math.max(percent, 0), 100) : 0;
    const ticks = 40;
    const start = -120;   // degrees clockwise from the top, opening downward
    const sweep = 240;
    const cx = size / 2;
    const cy = size / 2;
    const rOuter = size / 2 - 2;
    const rInner = rOuter - 12;
    const marks = Array.from({ length: ticks }, (_, i) => {
        const frac = ticks > 1 ? i / (ticks - 1) : 0;
        const rad = ((start + frac * sweep) * Math.PI) / 180;
        const sin = Math.sin(rad);
        const cos = Math.cos(rad);
        return {
            x1: cx + rInner * sin,
            y1: cy - rInner * cos,
            x2: cx + rOuter * sin,
            y2: cy - rOuter * cos,
            filled: frac <= safe / 100
        };
    });

    return (
        <div className="relative shrink-0" style={{ width: size, height: size }}>
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" className="block">
                {marks.map((m, i) => (
                    <line
                        key={i}
                        x1={m.x1}
                        y1={m.y1}
                        x2={m.x2}
                        y2={m.y2}
                        stroke={m.filled ? GAUGE_FILLED : GAUGE_TRACK}
                        strokeWidth={2.4}
                        strokeLinecap="round"
                        style={{ transition: 'stroke 500ms ease' }}
                    />
                ))}
            </svg>
            <div className="pointer-events-none absolute inset-x-0 flex flex-col items-center" style={{ top: '46%' }}>
                <div className="flex items-baseline gap-1">
                    <span className="text-xl font-bold leading-none text-ink-bright">{value ?? `${safe.toFixed(1)}%`}</span>
                </div>
                <span className="mt-1 text-[11px] leading-none text-ink-faint">{caption}</span>
            </div>
        </div>
    );
};

export const HardwarePanel: React.FC = () => {
    const { t } = useTranslation();
    // The panel always sits on the light workspace, so the metric tiles stay
    // neutral instead of borrowing palette colours that belong to the chrome.
    const monochrome = true;
    const [stats, setStats] = useState<HardwareStats | null>(null);
    const timer = useRef<number | null>(null);

    const refresh = useCallback(async () => {
        if (!window.electronAPI?.getHardwareStats) return;
        try {
            setStats(await window.electronAPI.getHardwareStats());
        } catch (_error) {
            setStats(previous => previous ?? { ok: false });
        }
    }, []);

    useEffect(() => {
        refresh();
        // Poll only while the dashboard is visible, and back off when the
        // window is in the background so an idle launcher stays quiet.
        const tick = () => {
            if (document.visibilityState === 'visible') refresh();
        };
        timer.current = window.setInterval(tick, 5000);
        const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', onVisible);
        return () => {
            if (timer.current) window.clearInterval(timer.current);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('focus', onVisible);
        };
    }, [refresh]);

    // The panel's data as plain text, for a support thread or a bug report.
    const [copied, setCopied] = useState(false);
    const [launcherVersion, setLauncherVersion] = useState<string | null>(null);
    const copyTimer = useRef<number | null>(null);

    useEffect(() => {
        window.electronAPI?.getLauncherVersion?.()
            .then(info => setLauncherVersion(info?.version || null))
            .catch(() => { /* the version line is optional */ });
        return () => { if (copyTimer.current) window.clearTimeout(copyTimer.current); };
    }, []);

    const copyReport = useCallback(async () => {
        if (!stats) return;
        const lines: string[] = [];
        lines.push(`${t('app.title')}${launcherVersion ? ` ${launcherVersion}` : ''}`);
        lines.push('');
        lines.push(t('hardware.title'));

        if (cpu) lines.push(`${t('hardware.processor')}: ${cpu.name}${cpu.ghz ? ` · ${cpu.ghz.toFixed(2)} GHz` : ''}`);
        if (memory) lines.push(`${t('hardware.memory')}: ${memory.percent}% (${gb(memory.used)} / ${gb(memory.total)} GB)`);
        if (disk) lines.push(`${t('hardware.disk')} ${disk.path} ${disk.percent}% (${gb(disk.used)} / ${gb(disk.total)} GB)`);
        if (gpu) {
            lines.push(`${t('hardware.gpu')}: ${gpu.name}`);
            lines.push(`${t('hardware.vram')}: ${gpu.percent}% (${gb(gpu.used)} / ${gb(gpu.total)} GB) · ${t('hardware.free')} ${gb(gpu.total - gpu.used)} GB`);
            const details = [
                gpu.temperature !== null ? `${t('hardware.temperature')} ${gpu.temperature.toFixed(1)} °C` : '',
                gpu.power !== null ? `${t('hardware.power')} ${gpu.power.toFixed(1)} W` : '',
                gpu.driver ? `${t('hardware.driver')} ${gpu.driver}` : ''
            ].filter(Boolean);
            if (details.length) lines.push(details.join(' · '));
        }

        const runtime = stats.runtime;
        if (runtime) {
            lines.push('');
            lines.push(t('hardware.runtime'));
            const rows: [string, string | null][] = [
                ['Python', runtime.python],
                ['PyTorch', runtime.torch],
                ['CUDA', runtime.cuda],
                ['Transformers', runtime.transformers],
                ['ComfyUI', runtime.comfy],
                ['Git', runtime.git]
            ];
            for (const [label, value] of rows) if (value) lines.push(`${label}: ${value}`);
        }

        const ok = await window.electronAPI?.copyText?.(lines.join('\n'));
        if (!ok) return;
        setCopied(true);
        if (copyTimer.current) window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
    }, [stats, launcherVersion, t]);

    const gpu = stats?.gpu || null;
    const memory = stats?.memory || null;
    const disk = stats?.disk || null;
    const cpu = stats?.cpu || null;
    const pytorch = stats?.pytorch || null;
    const reserved = Math.min(pytorch?.reserved || 0, gpu?.used || 0);
    const otherUsed = Math.max((gpu?.used || 0) - reserved, 0);

    // Memory split the panel can actually explain: what PyTorch holds, what the
    // rest of the machine uses, and what is still free.
    const segments = (() => {
        if (!gpu) return [];
        const total = gpu.total || 1;
        const reserved = Math.min(pytorch?.reserved || 0, gpu.used || 0);
        const other = Math.max((gpu.used || 0) - reserved, 0);
        const free = Math.max(total - (gpu.used || 0), 0);
        return [
            { key: 'torch', bytes: reserved, className: 'bg-brand' },
            { key: 'other', bytes: other, className: 'bg-brand/55' },
            { key: 'free', bytes: free, className: 'bg-surface-hover' }
        ].filter(part => part.bytes > 0);
    })();

    // The card stays the height of its tiles: stretching it to the window only
    // wraps the numbers in a large empty panel.
    return (
        <section className="mt-4 flex min-h-0 flex-col">
            <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="ui-section-title">
                    {t('hardware.title')}
                </h2>
                <button
                    type="button"
                    onClick={copyReport}
                    title={t('hardware.copy')}
                    className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[11px] text-ink-muted transition-colors duration-150 hover:border-line-strong hover:text-ink"
                >
                    {copied ? <Check size={12} className="text-green-500" /> : <Copy size={12} />}
                    {copied ? t('hardware.copied') : t('hardware.copy')}
                </button>
            </div>

            <div className="flex flex-col rounded-xl border border-line bg-surface-card p-3">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                    <div className="grid grid-cols-2 gap-3">
                        <Tile
                            label={t('hardware.processor')}
                            icon={<Cpu size={12} />}
                            value={cpu ? cpu.name : t('hardware.unavailable')}
                            sub={cpu && cpu.ghz ? `${cpu.ghz.toFixed(2)} GHz` : undefined}
                            compact
                            wrap
                            tone="brand"
                            mono={monochrome}
                        />
                        <Tile
                            label={t('hardware.memory')}
                            icon={<MemoryStick size={12} />}
                            value={memory ? `${memory.percent}%` : '—'}
                            sub={memory ? `${gb(memory.used)} / ${gb(memory.total)} GB` : undefined}
                            percent={memory?.percent ?? null}
                            tone="green"
                            mono={monochrome}
                        />
                        <Tile
                            label={`${t('hardware.disk')} ${disk?.path || ''}`.trim()}
                            icon={<HardDrive size={12} />}
                            value={disk ? `${disk.percent}%` : '—'}
                            sub={disk ? `${gb(disk.used)} / ${gb(disk.total)} GB` : undefined}
                            percent={disk?.percent ?? null}
                            tone="amber"
                            mono={monochrome}
                        />
                        <div className="min-w-0 rounded-lg border border-line/60 bg-surface-page/50 px-3 py-2">
                            <div className="mb-1.5 flex items-center gap-1 text-[11px] text-ink-muted">
                                <Package size={12} className="shrink-0 text-ink-faint" />
                                <span className="truncate">{t('hardware.runtime')}</span>
                            </div>
                            <div className="mt-1 flex flex-col gap-0.5">
                                {[
                                    ['Python', stats?.runtime?.python],
                                    ['PyTorch', stats?.runtime?.torch],
                                    ['CUDA', stats?.runtime?.cuda],
                                    ['Transformers', stats?.runtime?.transformers]
                                ].map(([label, value]) => (
                                    <div key={label as string} className="flex items-baseline justify-between gap-2 text-[11px] leading-4">
                                        <span className="shrink-0 text-ink-faint">{label}</span>
                                        <span className="truncate text-right text-ink" title={(value as string) || ''}>
                                            {(value as string) || '—'}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>

                    <div className={`flex min-w-0 flex-col justify-center rounded-lg border px-3 py-2 ${monochrome ? 'border-line/60 bg-surface-page/50' : 'border-cyan-500/20 bg-cyan-500/5'}`}>
                        {gpu ? (
                            <>
                                {/* The gauge carries the headline VRAM percentage;
                                    the column beside it keeps the GPU name and the
                                    used / total / free breakdown. */}
                                <div className="mt-1.5 flex items-center gap-3">
                                    <RadialGauge percent={gpu.percent} caption={t('hardware.vram')} />
                                    <div className="min-w-0 flex-1">
                                        <div className="flex min-w-0 items-center gap-1.5">
                                            <Gpu size={12} className="shrink-0 text-ink-faint" />
                                            <span className="truncate text-xs text-ink" title={gpu.name}>{gpu.name}</span>
                                        </div>
                                        <div className="mt-1 text-[11px] leading-4 text-ink-faint">
                                            {gb(gpu.used)} / {gb(gpu.total)} GB
                                        </div>
                                        <div className="text-[11px] leading-4 text-ink-faint">
                                            {t('hardware.free')} {gb(Math.max(gpu.total - gpu.used, 0))} GB
                                        </div>
                                    </div>
                                </div>

                                <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-surface-hover">
                                    {segments.map(part => (
                                        <div
                                            key={part.key}
                                            className={`h-full transition-[width] duration-500 ease-out ${part.className}`}
                                            style={{ width: `${(part.bytes / (gpu.total || 1)) * 100}%` }}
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
                                        {t('hardware.free')}: {gb(gpu.total - gpu.used)} GB
                                    </span>
                                </div>

                                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-ink-soft">
                                    <span className="rounded-md bg-surface-card px-2 py-0.5">{t('hardware.total')}: {gb(gpu.total)} GB</span>
                                    {gpu.temperature !== null && (
                                        <span className="rounded-md bg-surface-card px-2 py-0.5">{t('hardware.temperature')}: {gpu.temperature.toFixed(1)} °C</span>
                                    )}
                                    {gpu.power !== null && (
                                        <span className="rounded-md bg-surface-card px-2 py-0.5">{t('hardware.power')}: {gpu.power.toFixed(1)} W</span>
                                    )}
                                    {gpu.driver && (
                                        <span className="rounded-md bg-surface-card px-2 py-0.5">{t('hardware.driver')}: {gpu.driver}</span>
                                    )}
                                </div>
                            </>
                        ) : (
                            <div className="flex h-full items-center justify-center text-xs text-ink-faint">
                                {t('hardware.noGpu')}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </section>
    );
};

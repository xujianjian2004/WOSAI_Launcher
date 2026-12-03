import React, { useCallback, useEffect, useRef, useState } from 'react';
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
    neutral: 'border-gray-700/60 bg-gray-900/50'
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
    value: string;
    sub?: string;
    percent?: number | null;
    compact?: boolean;
    wrap?: boolean;
    tone?: Tone;
    mono?: boolean;
}> = ({ label, value, sub, percent, compact, wrap, tone = 'neutral', mono = false }) => (
    <div className={`min-w-0 rounded-lg border px-3 py-2 ${mono ? TILE_TONE.neutral : TILE_TONE[tone]}`}>
        <div className="truncate text-[11px] text-gray-400" title={label}>{label}</div>
        <div
            className={`mt-1 text-gray-100 ${compact ? 'text-xs leading-4 font-medium' : 'text-lg leading-6 font-semibold'} ${wrap ? 'line-clamp-2 break-words' : 'truncate'}`}
            title={value}
        >
            {value}
        </div>
        {sub && <div className="mt-0.5 truncate text-[11px] text-gray-500">{sub}</div>}
        {typeof percent === 'number' && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-700/70">
                <div
                    className={`h-full rounded-full transition-[width] duration-500 ease-out ${mono ? 'bg-gray-500' : BAR_TONE[tone]}`}
                    style={{ width: `${Math.min(Math.max(percent, 0), 100)}%` }}
                />
            </div>
        )}
    </div>
);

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
            { key: 'free', bytes: free, className: 'bg-gray-700' }
        ].filter(part => part.bytes > 0);
    })();

    // The card stays the height of its tiles: stretching it to the window only
    // wraps the numbers in a large empty panel.
    return (
        <section className="mt-4 flex min-h-0 flex-col">
            <h2 className="ui-section-title mb-3">
                {t('hardware.title')}
            </h2>

            <div className="flex flex-col rounded-xl border border-gray-700 bg-gray-800 p-3">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                    <div className="grid grid-cols-2 gap-3">
                        <Tile
                            label={t('hardware.processor')}
                            value={cpu ? cpu.name : t('hardware.unavailable')}
                            sub={cpu && cpu.ghz ? `${cpu.ghz.toFixed(2)} GHz` : undefined}
                            compact
                            wrap
                            tone="brand"
                            mono={monochrome}
                        />
                        <Tile
                            label={t('hardware.memory')}
                            value={memory ? `${memory.percent}%` : '—'}
                            sub={memory ? `${gb(memory.used)} / ${gb(memory.total)} GB` : undefined}
                            percent={memory?.percent ?? null}
                            tone="green"
                            mono={monochrome}
                        />
                        <Tile
                            label={`${t('hardware.disk')} ${disk?.path || ''}`.trim()}
                            value={disk ? `${disk.percent}%` : '—'}
                            sub={disk ? `${gb(disk.used)} / ${gb(disk.total)} GB` : undefined}
                            percent={disk?.percent ?? null}
                            tone="amber"
                            mono={monochrome}
                        />
                        <div className="min-w-0 rounded-lg border border-gray-700/60 bg-gray-900/50 px-3 py-2">
                            <div className="text-[11px] text-gray-400">{t('hardware.runtime')}</div>
                            <div className="mt-1 flex flex-col gap-0.5">
                                {[
                                    ['Python', stats?.runtime?.python],
                                    ['PyTorch', stats?.runtime?.torch],
                                    ['CUDA', stats?.runtime?.cuda],
                                    ['Transformers', stats?.runtime?.transformers]
                                ].map(([label, value]) => (
                                    <div key={label as string} className="flex items-baseline justify-between gap-2 text-[11px] leading-4">
                                        <span className="shrink-0 text-gray-500">{label}</span>
                                        <span className="truncate text-right text-gray-200" title={(value as string) || ''}>
                                            {(value as string) || '—'}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>

                    <div className={`flex min-w-0 flex-col justify-center rounded-lg border px-3 py-2 ${monochrome ? 'border-gray-700/60 bg-gray-900/50' : 'border-cyan-500/20 bg-cyan-500/5'}`}>
                        {gpu ? (
                            <>
                                <div className="flex min-w-0 items-baseline gap-2">
                                    <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                                        {t('hardware.gpu')}
                                    </span>
                                    <span className="truncate text-xs text-gray-200" title={gpu.name}>{gpu.name}</span>
                                </div>

                                {/* VRAM reads as the headline of the GPU card; the
                                    tile it used to occupy now shows the runtime. */}
                                <div className="mt-1.5 flex items-baseline gap-2">
                                    <span className="text-lg font-semibold leading-6 text-gray-100">{gpu.percent}%</span>
                                    <span className="text-[11px] text-gray-500">{gb(gpu.used)} / {gb(gpu.total)} GB</span>
                                </div>

                                <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-gray-700">
                                    {segments.map(part => (
                                        <div
                                            key={part.key}
                                            className={`h-full transition-[width] duration-500 ease-out ${part.className}`}
                                            style={{ width: `${(part.bytes / (gpu.total || 1)) * 100}%` }}
                                            title={`${t(`hardware.${part.key}`)}: ${gb(part.bytes)} GB`}
                                        />
                                    ))}
                                </div>

                                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-400">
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
                                        <span className="h-2 w-2 rounded-full bg-gray-600" />
                                        {t('hardware.free')}: {gb(gpu.total - gpu.used)} GB
                                    </span>
                                </div>

                                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-gray-300">
                                    <span className="rounded-md bg-gray-800 px-2 py-0.5">{t('hardware.total')}: {gb(gpu.total)} GB</span>
                                    {gpu.temperature !== null && (
                                        <span className="rounded-md bg-gray-800 px-2 py-0.5">{t('hardware.temperature')}: {gpu.temperature.toFixed(1)} °C</span>
                                    )}
                                    {gpu.power !== null && (
                                        <span className="rounded-md bg-gray-800 px-2 py-0.5">{t('hardware.power')}: {gpu.power.toFixed(1)} W</span>
                                    )}
                                    {gpu.driver && (
                                        <span className="rounded-md bg-gray-800 px-2 py-0.5">{t('hardware.driver')}: {gpu.driver}</span>
                                    )}
                                </div>
                            </>
                        ) : (
                            <div className="flex h-full items-center justify-center text-xs text-gray-500">
                                {t('hardware.noGpu')}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </section>
    );
};

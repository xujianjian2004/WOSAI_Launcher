import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Cpu, MemoryStick, Package } from 'lucide-react';
import { HardwareStats } from '../types';
import { useTranslation } from '../i18n';
import { Tile, gb, diskMediaLabel } from './HardwareTile';
import { RadialGauge } from './RadialGauge';
import { HardwareDiskTile } from './HardwareDiskTile';
import { HardwareGpuTile } from './HardwareGpuTile';

interface HardwarePanelProps {
    /** ComfyUI running/starting: poll hot metrics fast; idle backs off. */
    busy?: boolean;
}

/**
 * cuDNN reports an integer build id: five digits encode
 * major*10000 + minor*100 + patch (92000 → 9.20.0), the legacy four-digit
 * form encodes major*1000 + minor*100 + patch (7605 → 7.6.5).
 */
const formatCudnn = (raw: string | null | undefined): string | null => {
    if (!raw) return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return raw;
    if (n >= 10000) return `${Math.floor(n / 10000)}.${Math.floor(n / 100) % 100}.${n % 100}`;
    return `${Math.floor(n / 1000)}.${Math.floor(n / 100) % 10}.${n % 100}`;
};

const formatFfmpeg = (raw: string | null | undefined): string | null =>
    raw ? raw.replace(/-.*$/, '') : null;

/** SageAttention carries a local build suffix ("+cu130torch2.10...") that is
    only noise in both the panel and the copy report. */
const formatSageAttention = (raw: string | null | undefined): string | null =>
    raw ? raw.split('+')[0] : null;

/**
 * Runtime readout rows for the three-column grid: label and version sit
 * together as one unit. FFmpeg's full build string
 * ("8.1-full_build-www.gyan.dev") never fits a column, so the panel keeps
 * only the version; SageAttention's local suffix ("+cu130torch2.10...") is
 * dropped for the same reason. The copy report shares these trimmed values.
 */
const buildRuntimeRows = (runtime: HardwareStats['runtime']): Array<[string, string | null | undefined]> => [
    ['Python', runtime?.python],
    ['PyTorch', runtime?.torch],
    ['CUDA', runtime?.cuda],
    ['Transformers', runtime?.transformers],
    ['Diffusers', runtime?.packages?.diffusers],
    ['cuDNN', formatCudnn(runtime?.cudnn)],
    ['SageAttention', formatSageAttention(runtime?.packages?.sageattention)],
    ['FFmpeg', formatFfmpeg(runtime?.ffmpeg)],
    ['Git', runtime?.git]
];

export const HardwarePanel: React.FC<HardwarePanelProps> = ({ busy = false }) => {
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
            setStats((previous) => previous ?? { ok: false });
        }
    }, []);

    useEffect(() => {
        refresh();
        // Adaptive polling: 5s while ComfyUI runs (metrics move), 15s when idle,
        // and no timer at all while the window is hidden — visibility/focus
        // events restart it with an immediate refresh.
        const intervalMs = busy ? 5000 : 15000;
        const stop = () => {
            if (timer.current) {
                window.clearInterval(timer.current);
                timer.current = null;
            }
        };
        const start = () => {
            stop();
            if (document.visibilityState === 'visible') {
                timer.current = window.setInterval(refresh, intervalMs);
            }
        };
        start();
        const onVisible = () => {
            if (document.visibilityState === 'visible') {
                refresh();
                start();
            } else stop();
        };
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', onVisible);
        return () => {
            stop();
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('focus', onVisible);
        };
    }, [refresh, busy]);

    // The panel's data as plain text, for a support thread or a bug report.
    const [copied, setCopied] = useState(false);
    const [launcherVersion, setLauncherVersion] = useState<string | null>(null);
    const copyTimer = useRef<number | null>(null);

    useEffect(() => {
        window.electronAPI
            ?.getLauncherVersion?.()
            .then((info) => setLauncherVersion(info?.version || null))
            .catch(() => {
                /* the version line is optional */
            });
        return () => {
            if (copyTimer.current) window.clearTimeout(copyTimer.current);
        };
    }, []);

    const gpu = stats?.gpu || null;
    const memory = stats?.memory || null;
    const disk = stats?.disk || null;
    const disks = useMemo(
        () => (stats?.disks?.length ? stats.disks : disk ? [disk] : []),
        [stats?.disks, disk]
    );
    const gpus = useMemo(() => {
        if (stats?.gpus?.length) return stats.gpus;
        return gpu ? [gpu] : [];
    }, [stats?.gpus, gpu]);
    const cpu = stats?.cpu || null;
    const loading = !stats;
    const statsReady = Boolean(stats && stats.ok !== false);

    // The VRAM dial aggregates every GPU that reports live memory: a 2-card
    // rig shows total occupancy; static CIM-only adapters are skipped.
    const vramPercent = useMemo(() => {
        const live = gpus.filter(
            (g) => typeof g.used === 'number' && typeof g.total === 'number' && g.total > 0
        );
        if (!live.length) return null;
        const used = live.reduce((sum, g) => sum + (g.used || 0), 0);
        const total = live.reduce((sum, g) => sum + (g.total || 0), 0);
        return total ? Number(((used / total) * 100).toFixed(1)) : null;
    }, [gpus]);

    const copyReport = useCallback(async () => {
        if (!stats || stats.ok === false) return;
        const lines: string[] = [];
        lines.push(`${t('app.title')}${launcherVersion ? ` ${launcherVersion}` : ''}`);
        lines.push('');
        lines.push(t('hardware.title'));

        if (cpu)
            lines.push(
                `${t('hardware.processor')}: ${cpu.name}${cpu.ghz ? ` · ${cpu.ghz.toFixed(2)} GHz` : ''}`
            );
        if (memory && memory.model) lines.push(`${t('hardware.memory')}: ${memory.model}`);
        if (disks.length) {
            for (const d of disks) {
                const media = diskMediaLabel(d.mediaType);
                const model = d.model ? ` · ${d.model}` : '';
                lines.push(`${t('hardware.disk')} ${d.path}${media ? ` ${media}` : ''}${model}`);
            }
        } else if (disk) lines.push(`${t('hardware.disk')} ${disk.path}`);
        for (let i = 0; i < gpus.length; i++) {
            const g = gpus[i];
            const details = [
                g.temperature !== null ? `${t('hardware.temperature')} ${g.temperature.toFixed(1)} °C` : '',
                g.power !== null ? `${t('hardware.power')} ${g.power.toFixed(1)} W` : '',
                g.driver ? `${t('hardware.driver')} ${g.driver}` : ''
            ].filter(Boolean);
            lines.push(
                `${t('hardware.gpu')}${gpus.length > 1 ? ` ${i + 1}` : ''}: ${g.name}${details.length ? ` · ${details.join(' · ')}` : ''}`
            );
        }

        const runtime = stats.runtime;
        if (runtime) {
            lines.push('');
            lines.push(t('hardware.runtime'));
            const rows: [string, string | null | undefined][] = [
                ['Python', runtime.python],
                ['PyTorch', runtime.torch],
                ['CUDA', runtime.cuda],
                ['Transformers', runtime.transformers],
                ['Diffusers', runtime.packages?.diffusers],
                ['cuDNN', formatCudnn(runtime.cudnn)],
                ['SageAttention', formatSageAttention(runtime.packages?.sageattention)],
                ['FFmpeg', formatFfmpeg(runtime.ffmpeg)],
                [
                    'ComfyUI',
                    runtime.comfy ? [runtime.comfy, runtime.comfyAt].filter(Boolean).join(' · ') : null
                ],
                ['Git', runtime.git]
            ];
            for (const [label, value] of rows) if (value) lines.push(`${label}: ${value}`);
        }

        const ok = await window.electronAPI?.copyText?.(lines.join('\n'));
        if (!ok) return;
        setCopied(true);
        if (copyTimer.current) window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
    }, [stats, launcherVersion, t, cpu, disk, disks, gpus, memory]);

    const runtimeColumns = [0, 1, 2].map((column) =>
        buildRuntimeRows(stats?.runtime).filter((_, index) => index % 3 === column)
    );

    // The card stays the height of its tiles: stretching it to the window only
    // wraps the numbers in a large empty panel.
    return (
        <section className="mt-3 flex min-h-0 flex-col">
            <div className="mb-2 flex items-center justify-between gap-3">
                <h2 className="ui-section-title">{t('hardware.title')}</h2>
                <button
                    type="button"
                    onClick={copyReport}
                    disabled={!statsReady}
                    className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[11px] text-ink-muted transition-colors duration-150 hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:border-line disabled:hover:text-ink-muted"
                >
                    {copied ? <Check size={12} className="text-green-500" /> : <Copy size={12} />}
                    {copied ? t('hardware.copied') : t('hardware.copy')}
                </button>
            </div>

            <div className="flex flex-col rounded-xl border border-line bg-surface-card p-2.5">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                    <div className="grid grid-cols-2 gap-3">
                        <Tile
                            label={t('hardware.processor')}
                            icon={<Cpu size={12} />}
                            value={
                                cpu ? cpu.name : loading ? t('hardware.detecting') : t('hardware.unavailable')
                            }
                            sub={cpu && cpu.ghz ? `${cpu.ghz.toFixed(2)} GHz` : undefined}
                            loading={loading}
                            compact
                            wrap
                            tone="brand"
                            mono={monochrome}
                        />
                        <Tile
                            label={t('hardware.memory')}
                            icon={<MemoryStick size={12} />}
                            value={
                                memory
                                    ? `${gb(memory.used)} / ${gb(memory.total)} GB`
                                    : loading
                                      ? t('hardware.detecting')
                                      : '—'
                            }
                            sub={
                                memory
                                    ? `${t('hardware.free')} ${gb(Math.max(memory.total - memory.used, 0))} GB`
                                    : undefined
                            }
                            meta={memory?.model || undefined}
                            metaTitle={memory?.modelDetail || memory?.model || undefined}
                            percent={memory?.percent ?? null}
                            loading={loading}
                            compact
                            tone="green"
                            mono={monochrome}
                        />
                        <div className={`min-w-0 ${gpus.length > 1 ? 'col-span-2' : ''}`}>
                            <HardwareDiskTile disks={disks} homeDisk={disk} loading={loading} />
                        </div>
                        <div className={`min-w-0 ${gpus.length > 1 ? 'col-span-2' : ''}`}>
                            <HardwareGpuTile gpus={gpus} pytorch={stats?.pytorch} loading={loading} />
                        </div>
                    </div>

                    <div
                        className={`flex min-w-0 flex-col justify-center rounded-lg border px-3 py-1.5 ${monochrome ? 'border-line/60 bg-surface-page/50' : 'border-cyan-500/20 bg-cyan-500/5'}`}
                    >
                        {/* Three identical HUD dials: VRAM, memory and CPU all
                            carry the full tick ring and scale numbers. */}
                        <div className="flex items-center justify-around gap-2">
                            <RadialGauge
                                percent={vramPercent}
                                caption={t('hardware.vram')}
                                size={128}
                                detailed
                            />
                            <RadialGauge
                                percent={memory ? memory.percent : null}
                                caption={t('hardware.memory')}
                                size={128}
                                detailed
                            />
                            <RadialGauge
                                percent={cpu ? cpu.percent : null}
                                caption={t('hardware.processor')}
                                size={128}
                                detailed
                            />
                        </div>

                        {/* Runtime versions: three content-sized columns spread
                            evenly across the card. Each cell keeps label and
                            value adjacent (left aligned). The hairlines are
                            their own flex items, so justify-between centres
                            them in the gaps between columns; they stretch the
                            full three-row height. Column wrappers shrink and
                            truncate when the window narrows. */}
                        <div className="mt-1.5 flex items-center gap-1 text-[11px] text-ink-muted">
                            <Package size={12} className="shrink-0 text-ink-faint" />
                            <span>{t('hardware.runtime')}</span>
                        </div>
                        <div className="mt-0.5 flex items-stretch justify-between gap-x-2">
                            {runtimeColumns.map((column, columnIndex) => (
                                <React.Fragment key={columnIndex}>
                                    {columnIndex > 0 && (
                                        <span
                                            aria-hidden="true"
                                            className="w-px shrink-0 self-stretch bg-line/60"
                                        />
                                    )}
                                    <div className="flex min-w-0 flex-col gap-1">
                                        {column.map(([label, value]) => (
                                            <div
                                                key={label}
                                                className="flex min-w-0 items-baseline gap-2.5 text-[11px] leading-4"
                                            >
                                                <span className="shrink-0 text-ink-faint">{label}</span>
                                                <span
                                                    className="min-w-0 truncate font-medium tabular-nums text-ink"
                                                    title={value || ''}
                                                >
                                                    {value || '—'}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </React.Fragment>
                            ))}
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
};

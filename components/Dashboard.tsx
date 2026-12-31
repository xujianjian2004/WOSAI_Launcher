import React, { useCallback, useEffect, useState } from 'react';
import {
    Play,
    Square,
    Cpu,
    Zap,
    ChevronRight,
    Megaphone,
    X,
    Image as ImageIcon,
    RotateCcw
} from 'lucide-react';
import buildInfo from '../build-info.json';
import { AppStatus, RunMode, AnnouncementItem } from '../types';
import { useTranslation } from '../i18n';
import { useTheme } from '../ThemeContext';
import { useBannerEditor } from '../hooks/useBannerEditor';
import { safeHttpUrl } from '../services/safeUrl';
import { HardwarePanel } from './HardwarePanel';
import { ThemeQuickSwitch } from './ThemeQuickSwitch';
import { BannerCropDialog } from './BannerCropDialog';

const READ_KEY = 'launcher_read_announcements';
const readIds = (): string[] => {
    try {
        const parsed = JSON.parse(localStorage.getItem(READ_KEY) || '[]');
        // A corrupt value (a bare number/object/string is still valid JSON) would
        // make `new Set(parsed)` throw and crash the whole Dashboard render.
        return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch (_e) {
        return [];
    }
};

const AnnouncementBanner: React.FC = () => {
    const { t } = useTranslation();
    const [items, setItems] = useState<AnnouncementItem[]>([]);

    useEffect(() => {
        if (!window.electronAPI?.getAnnouncements) return;
        window.electronAPI
            .getAnnouncements()
            .then((res) => {
                if (!res.ok) return;
                const read = new Set(readIds());
                setItems((res.items || []).filter((i) => !read.has(i.id)));
            })
            .catch(() => {
                /* offline is fine */
            });
    }, []);

    const dismiss = (id: string) => {
        const read = new Set(readIds());
        read.add(id);
        try {
            localStorage.setItem(READ_KEY, JSON.stringify([...read]));
        } catch (_e) {}
        setItems((prev) => prev.filter((i) => i.id !== id));
    };

    if (!items.length) return null;
    const top = items[0];
    // Sanitize the remote-supplied URL before it reaches an <a href>: a polluted
    // announcement feed or a hijacked mirror could hand back javascript:/data:.
    const safeUrl = safeHttpUrl(top.url);
    const tone =
        top.level === 'critical'
            ? 'border-red-600/40 text-red-300'
            : top.level === 'warning'
              ? 'border-amber-600/40 text-amber-300'
              : 'border-line text-ink';
    return (
        <div className={`mt-3 flex items-start gap-3 rounded-lg border bg-surface-card px-4 py-2.5 ${tone}`}>
            <Megaphone size={16} className="mt-0.5 shrink-0 opacity-80" />
            <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-ink-bright">{top.title}</div>
                {top.body && <div className="mt-0.5 text-xs text-ink-muted line-clamp-2">{top.body}</div>}
                {safeUrl && (
                    <a
                        href={safeUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={() => dismiss(top.id)}
                        className="mt-1 inline-flex items-center gap-1 text-xs text-brand hover:underline"
                    >
                        {t('common.more')} <ChevronRight size={11} />
                    </a>
                )}
            </div>
            <button
                onClick={() => dismiss(top.id)}
                className="shrink-0 text-ink-faint hover:text-ink-soft"
                aria-label={t('common.close')}
            >
                <X size={14} />
            </button>
        </div>
    );
};

interface DashboardProps {
    status: AppStatus;
    /** Active environment id — quick directories re-resolve when it changes. */
    activeEnvId?: string;
    mode: RunMode;
    comfyVersion: { hash: string; date: string };
    launcherVersion?: { version: string; buildDate: string };
    onToggleMode: (mode: RunMode) => void;
    onStart: () => void;
    onStop: () => void;
    /** Click on the ComfyUI hash → Versions page, matching kernel tab. */
    onVersionJump?: () => void;
    /** Transient toast for wallpaper actions (same shell notice as other pages). */
    onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

// 快捷入口（主进程会扫描桌面版 ComfyUI-Shared 并回填真实路径；此处为同步首屏兜底）
interface DirectoryShortcut {
    key: string;
    labelKey: string;
    path: string;
    hint: string;
}

const SHORTCUT_LABEL_KEYS: Record<string, string> = {
    rootDir: 'dashboard.rootDir',
    customNodes: 'dashboard.customNodes',
    inputDir: 'dashboard.inputDir',
    outputDir: 'dashboard.outputDir',
    workflowDir: 'dashboard.workflowDir',
    modelsDir: 'dashboard.modelsDir'
};

const FALLBACK_DIRECTORY_SHORTCUTS: DirectoryShortcut[] = [
    { key: 'rootDir', labelKey: 'dashboard.rootDir', path: '', hint: 'ComfyUI' },
    {
        key: 'customNodes',
        labelKey: 'dashboard.customNodes',
        path: 'ComfyUI\\custom_nodes',
        hint: 'custom_nodes'
    },
    { key: 'inputDir', labelKey: 'dashboard.inputDir', path: 'ComfyUI\\input', hint: 'input' },
    { key: 'outputDir', labelKey: 'dashboard.outputDir', path: 'ComfyUI\\output', hint: 'output' },
    {
        key: 'workflowDir',
        labelKey: 'dashboard.workflowDir',
        path: 'ComfyUI\\user\\default\\workflows',
        hint: 'workflows'
    },
    { key: 'modelsDir', labelKey: 'dashboard.modelsDir', path: 'ComfyUI\\models', hint: 'models' }
];

export const Dashboard: React.FC<DashboardProps> = ({
    status,
    activeEnvId,
    mode,
    comfyVersion,
    launcherVersion = buildInfo,
    onToggleMode,
    onStart,
    onStop,
    onVersionJump,
    onNotify
}) => {
    // i18n
    const { t } = useTranslation();
    const { banner, customBanner } = useTheme();
    const notifyBanner = useCallback(
        (text: string, tone: 'ok' | 'err') => {
            onNotify?.(text, tone === 'ok' ? 'success' : 'error');
        },
        [onNotify]
    );
    const { cropSource, pickBanner, applyCrop, clearBanner, cancelCrop } = useBannerEditor({
        t,
        onResult: notifyBanner
    });
    const [directoryShortcuts, setDirectoryShortcuts] = useState<DirectoryShortcut[]>(
        FALLBACK_DIRECTORY_SHORTCUTS
    );

    // Resolve real folders from the main process: ComfyUI Desktop stores
    // input/output/models under ComfyUI-Shared, not inside the install copy,
    // while portable packages keep them inside the install. Re-runs whenever the
    // active environment switches so the cards never point at another install.
    useEffect(() => {
        const api = window.electronAPI;
        if (!api?.getQuickDirectories) return;
        let cancelled = false;
        api.getQuickDirectories()
            .then((entries) => {
                if (cancelled || !Array.isArray(entries)) return;
                const next: DirectoryShortcut[] = [];
                for (const entry of entries) {
                    const labelKey = entry && SHORTCUT_LABEL_KEYS[entry.key];
                    if (!labelKey || typeof entry.path !== 'string') continue;
                    const hint =
                        typeof entry.hint === 'string' && entry.hint
                            ? entry.hint
                            : entry.path.split(/[\\/]/).filter(Boolean).pop() || entry.key;
                    next.push({ key: entry.key, labelKey, path: entry.path, hint });
                }
                if (next.length) setDirectoryShortcuts(next);
            })
            .catch(() => {
                /* keep static fallback when resolution fails */
            });
        return () => {
            cancelled = true;
        };
    }, [activeEnvId]);

    // Load saved mode from localStorage
    useEffect(() => {
        const savedMode = localStorage.getItem('comfyui_run_mode');
        if (savedMode && (savedMode === 'CPU' || savedMode === 'GPU')) {
            onToggleMode(savedMode as RunMode);
        }
    }, [onToggleMode]);

    const handleModeToggle = (newMode: RunMode) => {
        onToggleMode(newMode);
        localStorage.setItem('comfyui_run_mode', newMode);
    };

    const handleOpenDirectory = async (path: string) => {
        try {
            await window.electronAPI?.openDirectory?.(path);
        } catch (error) {
            console.error('Failed to open directory:', error);
        }
    };

    const isRunning = status === AppStatus.RUNNING || status === AppStatus.STARTING;
    // Four visual states drive the launch control's motion language: stopped is
    // still, starting/stopping spin (busy), running pulses. STOPPING counts as
    // active so the control never flips back to a green Play while the child is
    // still shutting down.
    const btnState =
        status === AppStatus.STARTING
            ? 'starting'
            : status === AppStatus.RUNNING
              ? 'running'
              : status === AppStatus.STOPPING
                ? 'stopping'
                : 'stopped';
    const isActive = btnState !== 'stopped';
    const isBusy = btnState === 'starting' || btnState === 'stopping';
    const comfyVersionFailed =
        !comfyVersion.hash || comfyVersion.hash === 'Error' || comfyVersion.hash === 'Unknown';

    return (
        <div className="h-full flex flex-col bg-surface-page overflow-hidden">
            {/* Banner — compact, with the product title on the left */}
            <div className="dash-hero group relative shrink-0 overflow-hidden">
                <img
                    src={banner}
                    alt=""
                    className="absolute inset-0 h-full w-full object-cover"
                    style={{ objectPosition: '50% 86%' }}
                    onError={(event) => {
                        (event.currentTarget as HTMLImageElement).style.opacity = '0';
                    }}
                />
                {/* No scrim: a wash of white or black greys the artwork, so the
                    text carries its own shadow instead. */}
                <div className="absolute inset-x-0 top-0 bottom-0 flex flex-col justify-center px-8">
                    <div className="hero-eyebrow text-xs font-medium">ComfyUI</div>
                    <h1 className="hero-title mt-1 text-2xl font-bold tracking-wide">
                        {t('dashboard.heroTitle')}
                    </h1>
                    <p className="hero-sub mt-1 text-sm">{t('dashboard.heroDesc')}</p>
                </div>

                {/* Quick palette strip: one click commits; the nebula blooms from the dot. */}
                <ThemeQuickSwitch className="absolute right-6 top-4 z-10" />

                {/* Wallpaper controls sit bottom-right so they never compete with
                    the theme strip; revealed on hero hover or keyboard focus. */}
                <div className="dash-hero-media pointer-events-none absolute bottom-4 right-6 z-10 flex items-center gap-1.5 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
                    {customBanner && (
                        <span className="glass-panel rounded-full border border-line px-2 py-1 text-[11px] font-medium text-ink-muted">
                            {t('appearance.bannerCustomBadge')}
                        </span>
                    )}
                    <button
                        type="button"
                        onClick={() => void pickBanner()}
                        className="glass-panel flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:border-brand hover:text-ink-bright"
                    >
                        <ImageIcon size={13} />
                        {t('appearance.bannerQuickPick')}
                    </button>
                    {customBanner && (
                        <button
                            type="button"
                            onClick={() => void clearBanner()}
                            title={t('appearance.customBannerClear')}
                            data-tip-placement="top"
                            aria-label={t('appearance.customBannerClear')}
                            className="glass-panel flex h-8 w-8 items-center justify-center rounded-full border border-line text-ink-muted transition-colors hover:border-brand hover:text-ink-bright"
                        >
                            <RotateCcw size={13} />
                        </button>
                    )}
                </div>
            </div>

            {/* Body: shortcuts and hardware */}
            <div className="flex-1 flex flex-col gap-3 px-8 pt-3 pb-3 overflow-hidden min-h-0">
                <AnnouncementBanner />

                {/* Folders */}
                <section className="flex-1 min-w-0 flex flex-col overflow-y-auto scrollbar-default pr-1">
                    <h2 className="ui-section-title mb-2">{t('dashboard.folders')}</h2>
                    <div className="grid grid-cols-6 gap-2 content-start xl:gap-3">
                        {directoryShortcuts.map((dir) => (
                            <button
                                key={dir.key}
                                onClick={() => handleOpenDirectory(dir.path)}
                                className="group flex min-w-0 items-center gap-1.5 rounded-lg border border-line bg-surface-card px-2 py-2 text-left transition-[background-color,border-color] duration-150 hover:bg-wash hover:border-brand xl:gap-3 xl:px-4"
                                title={dir.path || 'ComfyUI'}
                            >
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-xs text-ink transition-colors duration-150 group-hover:text-ink-bright xl:text-sm">
                                        {t(dir.labelKey)}
                                    </span>
                                    <span className="block truncate text-[11px] text-ink-faint xl:text-xs">
                                        {dir.hint}
                                    </span>
                                </span>
                                <ChevronRight
                                    size={14}
                                    className="hidden shrink-0 text-ink-fainter transition-colors duration-150 group-hover:text-brand xl:block"
                                />
                            </button>
                        ))}
                    </div>

                    <HardwarePanel busy={isRunning} />
                </section>
            </div>

            {/* Bottom bar: version info on the left, run controls on the right.
                Shares the page surface (no divider, no lighter fill) so the
                whole window reads as one flat plane. */}
            <div className="shrink-0 bg-surface-page px-8 pt-2 pb-6 flex items-center gap-8 flex-wrap">
                <div className="flex-1 min-w-[280px] flex flex-col gap-1.5 text-xs text-ink-muted">
                    <div className="flex items-center gap-2">
                        <span className="w-24 shrink-0">{t('dashboard.launcherVersion')}</span>
                        <span className="text-ink tabular-nums">V{launcherVersion.version}</span>
                        <span className="text-ink-faint">{launcherVersion.buildDate}</span>
                    </div>
                    <div className="flex items-center gap-2">
                        <span className="w-24 shrink-0">{t('dashboard.comfyVersion')}</span>
                        {comfyVersionFailed ? (
                            <span className="text-statusWarning">{t('dashboard.versionUnknown')}</span>
                        ) : (
                            <button
                                type="button"
                                onClick={onVersionJump}
                                title={t('dashboard.versionJumpTip')}
                                data-tip-placement="top"
                                className="group flex min-w-0 items-center gap-2 rounded px-1 -mx-1 text-left transition-colors hover:bg-wash"
                            >
                                <span className="text-ink tabular-nums group-hover:text-brandInk group-hover:underline">
                                    {comfyVersion.hash}
                                </span>
                                {comfyVersion.date && (
                                    <span className="text-ink-faint">{comfyVersion.date}</span>
                                )}
                                <ChevronRight
                                    size={11}
                                    className="shrink-0 text-ink-fainter opacity-0 transition-opacity group-hover:opacity-100"
                                />
                            </button>
                        )}
                    </div>
                </div>

                <div className="flex items-center gap-6">
                    {/* Run Mode Switch — segmented control with a sliding thumb.
                        Fixed slot width so the control can never be squeezed
                        by the surrounding flex row. */}
                    <div
                        className="ui-segment shrink-0"
                        role="group"
                        aria-label={t('dashboard.runMode')}
                        style={{ '--seg-index': mode === RunMode.GPU ? 1 : 0 } as React.CSSProperties}
                    >
                        <span aria-hidden="true" className="ui-segment-thumb" />
                        <button
                            onClick={() => !isRunning && handleModeToggle(RunMode.CPU)}
                            aria-pressed={mode === RunMode.CPU}
                            className={`ui-segment-option ${mode === RunMode.CPU ? 'is-selected' : ''} ${isRunning ? 'opacity-60 cursor-not-allowed' : ''}`}
                        >
                            <Cpu size={15} /> CPU
                        </button>
                        <button
                            onClick={() => !isRunning && handleModeToggle(RunMode.GPU)}
                            aria-pressed={mode === RunMode.GPU}
                            className={`ui-segment-option ${mode === RunMode.GPU ? 'is-selected' : ''} ${isRunning ? 'opacity-60 cursor-not-allowed' : ''}`}
                        >
                            <Zap size={15} /> GPU
                        </button>
                    </div>

                    <div className="h-8 w-px bg-surface-hover" />

                    <div
                        className={`flex items-center gap-2 text-sm font-bold leading-none transition-colors duration-150 ${
                            status === AppStatus.RUNNING
                                ? 'text-statusSuccess'
                                : isBusy
                                  ? 'text-statusWarning'
                                  : 'text-ink-faint'
                        }`}
                        aria-live="polite"
                    >
                        {/* Decorative dot, always mounted so the label row never
                            shifts; the live/busy modifiers carry the motion. */}
                        <span
                            aria-hidden="true"
                            className={`ui-status-dot ${status === AppStatus.RUNNING ? 'ui-status-dot--live' : isBusy ? 'ui-status-dot--busy' : ''}`}
                        />
                        {status === AppStatus.RUNNING
                            ? t('dashboard.running')
                            : status === AppStatus.STARTING
                              ? t('dashboard.starting')
                              : status === AppStatus.STOPPING
                                ? t('dashboard.stopping')
                                : t('dashboard.stopped')}
                    </div>

                    <button
                        onClick={isActive ? onStop : onStart}
                        disabled={status === AppStatus.STOPPING}
                        title={isActive ? t('dashboard.stop') : t('dashboard.start')}
                        data-tip-placement="top"
                        aria-label={isActive ? t('dashboard.stop') : t('dashboard.start')}
                        data-state={btnState}
                        className={`ui-launch-btn w-12 h-12 rounded-full flex items-center justify-center shadow-lg transition-[background-color,transform,opacity] duration-150 enabled:hover:scale-105 enabled:active:scale-95 ${
                            btnState === 'stopped'
                                ? 'bg-green-500 enabled:hover:bg-green-600 text-[#FBF7F2] shadow-green-500/30'
                                : btnState === 'starting'
                                  ? 'bg-amber-500 enabled:hover:bg-amber-600 text-[#FBF7F2] shadow-amber-500/30'
                                  : 'bg-red-500 enabled:hover:bg-red-600 text-[#FBF7F2] shadow-red-500/30'
                        }`}
                    >
                        <span key={isActive ? 'stop' : 'play'} className="ui-launch-icon" aria-hidden="true">
                            {isActive ? (
                                <Square fill="currentColor" size={18} />
                            ) : (
                                <Play fill="currentColor" size={20} className="ml-0.5" />
                            )}
                        </span>
                    </button>
                </div>
            </div>

            {cropSource && (
                <BannerCropDialog
                    source={cropSource}
                    onCancel={cancelCrop}
                    onApply={(dataUrl) => {
                        void applyCrop(dataUrl);
                    }}
                />
            )}
        </div>
    );
};

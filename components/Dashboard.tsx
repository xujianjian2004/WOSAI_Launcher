import React, { useState, useEffect } from 'react';
import { Play, Square, Cpu, Zap, Folder, FolderInput, FolderOutput, FileJson, Boxes, HardDrive, ChevronRight, X } from 'lucide-react';
import buildInfo from '../build-info.json';
import { AppStatus, RunMode } from '../types';
import { useTranslation } from '../i18n';
import { useTheme } from '../ThemeContext';
import { HardwarePanel } from './HardwarePanel';
import {
    loadConfig,
    getCachedConfig,
    LauncherConfig,
    DEFAULT_CONFIG,
} from '../services/remoteConfig';

interface DashboardProps {
    status: AppStatus;
    mode: RunMode;
    comfyVersion: { hash: string; date: string };
    launcherVersion?: { version: string; buildDate: string };
    onToggleMode: (mode: RunMode) => void;
    onStart: () => void;
    onStop: () => void;
}

// 目录快捷方式配置（label 为翻译 key，path 相对于 ComfyUI 安装根目录）
const DIRECTORY_SHORTCUTS = [
    { labelKey: 'dashboard.rootDir', path: '', icon: Folder },
    { labelKey: 'dashboard.customNodes', path: 'ComfyUI\\custom_nodes', icon: Boxes },
    { labelKey: 'dashboard.inputDir', path: 'ComfyUI\\input', icon: FolderInput },
    { labelKey: 'dashboard.outputDir', path: 'ComfyUI\\output', icon: FolderOutput },
    { labelKey: 'dashboard.workflowDir', path: 'ComfyUI\\user\\default\\workflows', icon: FileJson },
    { labelKey: 'dashboard.modelsDir', path: 'ComfyUI\\models', icon: HardDrive }
];

export const Dashboard: React.FC<DashboardProps> = ({
    status,
    mode,
    comfyVersion,
    launcherVersion = buildInfo,
    onToggleMode,
    onStart,
    onStop
}) => {
    // i18n
    const { t, language } = useTranslation();

    // Remote config state - 使用共享配置服务
    const [config, setConfig] = useState<LauncherConfig>(() => getCachedConfig() || DEFAULT_CONFIG);
    // A promo that cannot be dismissed occupies prime space forever.
    const [announcementVisible, setAnnouncementVisible] = useState(
        () => localStorage.getItem('comfyui_announcement_dismissed') !== '1'
    );

    // Load remote config on mount - 使用共享配置服务
    useEffect(() => {
        loadConfig((updatedConfig) => {
            // 远程配置更新回调
            setConfig(updatedConfig);
        });
    }, []);

    // Load saved mode from localStorage
    useEffect(() => {
        const savedMode = localStorage.getItem('comfyui_run_mode');
        if (savedMode && (savedMode === 'CPU' || savedMode === 'GPU')) {
            onToggleMode(savedMode as RunMode);
        }
    }, []);

    const handleModeToggle = (newMode: RunMode) => {
        onToggleMode(newMode);
        localStorage.setItem('comfyui_run_mode', newMode);
    };

    const handleOpenDirectory = async (path: string) => {
        if (window.electronAPI && (window.electronAPI as any).openDirectory) {
            try {
                await (window.electronAPI as any).openDirectory(path);
            } catch (error) {
                console.error('Failed to open directory:', error);
            }
        }
    };

    const { banner, mode: uiMode } = useTheme();
    const lightHero = uiMode === 'light';
    const isRunning = status === AppStatus.RUNNING || status === AppStatus.STARTING;
    const comfyVersionFailed = !comfyVersion.hash || comfyVersion.hash === 'Error' || comfyVersion.hash === 'Unknown';

    // Determine announcement title based on language
    const announcementTitle = (language === 'en' && config.announcement.title_en)
        ? config.announcement.title_en
        : (language === 'zh' && config.announcement.title_zh)
            ? config.announcement.title_zh
            : config.announcement.title;

    return (
        <div className="h-full flex flex-col bg-gray-900 overflow-hidden">

            {/* Banner — compact, with the product title on the left */}
            <div className="relative h-[168px] shrink-0 overflow-hidden">
                <img
                    src={banner}
                    alt=""
                    className="absolute inset-0 h-full w-full object-cover"
                    style={{ objectPosition: '50% 75%' }}
                    onError={(event) => { (event.currentTarget as HTMLImageElement).style.opacity = '0'; }}
                />
                {/* The hero artwork is the same for both modes; a dark scrim
                    keeps white text readable on dark themes, a light one keeps
                    dark text readable on light themes. */}
                <div
                    className={`absolute inset-0 bg-gradient-to-r ${lightHero
                        ? 'from-white/92 via-white/72 to-white/32'
                        : 'from-black/75 via-black/35 to-transparent'}`}
                />
                <div className="absolute left-8 top-1/2 -translate-y-1/2">
                    <div className={`text-xs font-medium ${lightHero ? 'text-gray-500' : 'text-white/70'}`}>ComfyUI</div>
                    <h1 className={`mt-1 text-2xl font-bold tracking-wide ${lightHero ? 'text-gray-100' : 'text-white'}`}>{t('dashboard.heroTitle')}</h1>
                    <p className={`mt-1 text-sm ${lightHero ? 'text-gray-400' : 'text-white/75'}`}>{t('dashboard.heroDesc')}</p>
                </div>
            </div>

            {/* Body: folders on the left, announcement on the right */}
            <div className="flex-1 flex gap-6 px-8 py-6 overflow-hidden min-h-0">

                {/* Folders */}
                <section className="flex-1 min-w-0 flex flex-col overflow-y-auto scrollbar-default pr-1">
                    <h2 className="ui-section-title mb-3">{t('dashboard.folders')}</h2>
                    <div className="grid grid-cols-3 gap-3 content-start">
                        {DIRECTORY_SHORTCUTS.map((dir) => {
                            const Icon = dir.icon;
                            return (
                                <button
                                    key={dir.labelKey}
                                    onClick={() => handleOpenDirectory(dir.path)}
                                    className="group flex items-center gap-3 rounded-lg border border-gray-700 bg-gray-800 px-4 py-2.5 text-left transition-[background-color,border-color] duration-150 hover:bg-wash hover:border-brand"
                                    title={dir.path || 'ComfyUI'}
                                >
                                    <Icon size={18} className="shrink-0 text-gray-400 transition-colors duration-150 group-hover:text-brand" />
                                    <span className="min-w-0 flex-1">
                                        <span className="block text-sm text-gray-200 transition-colors duration-150 group-hover:text-gray-100">
                                            {t(dir.labelKey)}
                                        </span>
                                        <span className="block truncate text-xs text-gray-500">
                                            {dir.path.split('\\').pop() || 'ComfyUI'}
                                        </span>
                                    </span>
                                    <ChevronRight size={14} className="shrink-0 text-gray-600 transition-colors duration-150 group-hover:text-brand" />
                                </button>
                            );
                        })}
                    </div>

                    <HardwarePanel />
                </section>

                {/* Announcement */}
                <aside className="w-[300px] shrink-0 flex flex-col">
                    <h2 className="ui-section-title mb-3">{t('dashboard.announcementTitle')}</h2>
                    <div className="flex-1 min-h-0 overflow-y-auto scrollbar-default rounded-lg border border-gray-700 bg-gray-800 p-4">
                        {announcementVisible ? (
                            <div className="space-y-3">
                                <div className="flex items-start justify-between gap-3">
                                    <p className="text-sm leading-6 text-gray-300">{announcementTitle}</p>
                                    <button
                                        onClick={() => {
                                            setAnnouncementVisible(false);
                                            localStorage.setItem('comfyui_announcement_dismissed', '1');
                                        }}
                                        className="shrink-0 text-gray-500 hover:text-gray-300 transition-colors"
                                        title={t('dashboard.dismiss')}
                                        aria-label={t('dashboard.dismiss')}
                                    >
                                        <X size={13} />
                                    </button>
                                </div>
                                <p className="text-xs text-gray-500">{config.announcement.time}</p>
                            </div>
                        ) : (
                            <p className="text-sm text-gray-500">{t('dashboard.noAnnouncement')}</p>
                        )}
                    </div>
                </aside>
            </div>

            {/* Bottom bar: version info on the left, run controls on the right.
                Shares the page surface (no divider, no lighter fill) so the
                whole window reads as one flat plane. */}
            <div className="shrink-0 bg-gray-900 px-8 py-4 flex items-center gap-8 flex-wrap">
                <div className="flex-1 min-w-[280px] flex flex-col gap-1.5 text-xs text-gray-400">
                    <div className="flex items-center gap-2">
                        <span className="w-24 shrink-0">{t('dashboard.launcherVersion')}</span>
                        <span className="text-gray-200 font-mono">V{launcherVersion.version}</span>
                        <span className="text-gray-500">{launcherVersion.buildDate}</span>
                    </div>
                    <div className="flex items-center gap-2">
                        <span className="w-24 shrink-0">{t('dashboard.comfyVersion')}</span>
                        {comfyVersionFailed ? (
                            <span className="text-statusWarning">{t('dashboard.versionUnknown')}</span>
                        ) : (
                            <>
                                <span className="text-gray-200 font-mono">{comfyVersion.hash}</span>
                                {comfyVersion.date && <span className="text-gray-500">{comfyVersion.date}</span>}
                            </>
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
                            title={isRunning ? t('dashboard.modeLocked') : t('dashboard.runMode')}
                            className={`ui-segment-option ${mode === RunMode.CPU ? 'is-selected' : ''} ${isRunning ? 'opacity-60 cursor-not-allowed' : ''}`}
                        >
                            <Cpu size={15} /> CPU
                        </button>
                        <button
                            onClick={() => !isRunning && handleModeToggle(RunMode.GPU)}
                            aria-pressed={mode === RunMode.GPU}
                            title={isRunning ? t('dashboard.modeLocked') : t('dashboard.runMode')}
                            className={`ui-segment-option ${mode === RunMode.GPU ? 'is-selected' : ''} ${isRunning ? 'opacity-60 cursor-not-allowed' : ''}`}
                        >
                            <Zap size={15} /> GPU
                        </button>
                    </div>

                    <div className="h-8 w-px bg-gray-700" />

                    <div
                        className={`text-sm font-bold leading-none transition-colors duration-150 ${status === AppStatus.RUNNING ? 'text-green-400' :
                            status === AppStatus.STARTING ? 'text-yellow-400' : status === AppStatus.STOPPING ? 'text-yellow-400' : 'text-gray-500'
                            }`}
                        aria-live="polite"
                    >
                        {status === AppStatus.RUNNING ? t('dashboard.running') :
                            status === AppStatus.STARTING ? t('dashboard.starting') :
                            status === AppStatus.STOPPING ? t('dashboard.stopping') : t('dashboard.stopped')}
                    </div>

                    <button
                        onClick={isRunning ? onStop : onStart}
                        title={isRunning ? t('dashboard.stop') : t('dashboard.start')}
                        aria-label={isRunning ? t('dashboard.stop') : t('dashboard.start')}
                        className={`w-12 h-12 rounded-full flex items-center justify-center shadow-lg transition-[background-color,transform] duration-150 hover:scale-105 active:scale-95 ${isRunning
                            ? 'bg-red-500 hover:bg-red-600 text-white shadow-red-500/30'
                            : 'bg-green-500 hover:bg-green-600 text-white shadow-green-500/30'
                            }`}
                    >
                        {isRunning ? <Square fill="currentColor" size={18} /> : <Play fill="currentColor" size={20} className="ml-0.5" />}
                    </button>
                </div>
            </div>
        </div>
    );
};

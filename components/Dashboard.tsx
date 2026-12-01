import React, { useState, useEffect } from 'react';
import { Play, Square, Cpu, Zap, Folder, FolderInput, FolderOutput, FileJson, X } from 'lucide-react';
import buildInfo from '../build-info.json';
import { AppStatus, RunMode } from '../types';
import { useTranslation } from '../i18n';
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

// 目录快捷方式配置（label 为翻译 key）
const DIRECTORY_SHORTCUTS = [
    { labelKey: 'dashboard.rootDir', path: '', icon: Folder },
    { labelKey: 'dashboard.inputDir', path: 'ComfyUI\\input', icon: FolderInput },
    { labelKey: 'dashboard.outputDir', path: 'ComfyUI\\output', icon: FolderOutput },
    { labelKey: 'dashboard.workflowDir', path: 'ComfyUI\\user\\default\\workflows', icon: FileJson }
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

    const isRunning = status === AppStatus.RUNNING || status === AppStatus.STARTING;
    const comfyVersionFailed = !comfyVersion.hash || comfyVersion.hash === 'Error' || comfyVersion.hash === 'Unknown';

    // Determine announcement title based on language
    const announcementTitle = (language === 'en' && config.announcement.title_en)
        ? config.announcement.title_en
        : (language === 'zh' && config.announcement.title_zh)
            ? config.announcement.title_zh
            : config.announcement.title;

    return (
        <div className="h-full flex flex-col bg-gray-900 relative overflow-hidden">

            {/* Enlarged Banner Image */}
            <div className="flex-1 relative overflow-hidden">
                <div
                    className="absolute inset-0 bg-contain bg-center bg-no-repeat transition-opacity duration-300"
                    style={{ backgroundImage: `url(${config.banner})` }}
                >
                    <div className="absolute inset-0 bg-gradient-to-b from-black/20 via-transparent to-gray-900"></div>
                </div>
            </div>

            {/* Bottom Section */}
            <div className="shrink-0 bg-gray-800 border-t border-gray-700">

                {/* Announcement Row - dismissible, single line */}
                {announcementVisible && (
                <div className="px-6 py-2 border-b border-gray-700/60 bg-gray-800/40">
                    <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                            <span className="text-xs font-medium text-gray-400 shrink-0">{t('dashboard.announcement')}</span>
                            <span className="text-xs text-gray-300 truncate" title={announcementTitle}>{announcementTitle}</span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                            <span className="text-xs text-gray-400">{config.announcement.time}</span>
                            <button
                                onClick={() => {
                                    setAnnouncementVisible(false);
                                    localStorage.setItem('comfyui_announcement_dismissed', '1');
                                }}
                                className="text-gray-400 hover:text-gray-300 transition-colors"
                                title={t('dashboard.dismiss')}
                                aria-label={t('dashboard.dismiss')}
                            >
                                <X size={13} />
                            </button>
                        </div>
                    </div>
                </div>
                )}

                {/* Bottom bar: shortcuts + version info on the left, run controls on the right */}
                <div className="px-6 py-4 flex items-center gap-8 flex-wrap">

                    {/* Left: shortcuts + version info */}
                    <div className="flex-1 min-w-[320px] flex flex-col gap-3">
                        <div className="flex items-center gap-2 flex-wrap">
                            {DIRECTORY_SHORTCUTS.map((dir) => {
                                const Icon = dir.icon;
                                return (
                                    <button
                                        key={dir.labelKey}
                                        onClick={() => handleOpenDirectory(dir.path)}
                                        className="flex items-center gap-2 px-3 py-1.5 bg-gray-800 hover:bg-wash border border-gray-700 hover:border-brand rounded-md text-sm text-gray-300 hover:text-gray-100 transition-[background-color,border-color,color] duration-150 group"
                                        title={dir.path || 'ComfyUI'}
                                    >
                                        <Icon size={15} className="text-gray-400 transition-colors duration-150 group-hover:text-brand" />
                                        {t(dir.labelKey)}
                                    </button>
                                );
                            })}
                        </div>
                        <div className="flex items-center gap-4 flex-wrap text-xs text-gray-400">
                            <span className="flex items-center gap-1.5">
                                {t('dashboard.launcherVersion')}
                                <span className="text-gray-200 font-mono">V{launcherVersion.version}</span>
                                <span className="text-gray-400">{launcherVersion.buildDate}</span>
                            </span>
                            <span className="flex items-center gap-1.5">
                                {t('dashboard.comfyVersion')}
                                {comfyVersionFailed ? (
                                    <span className="text-statusWarning">{t('dashboard.versionUnknown')}</span>
                                ) : (
                                    <>
                                        <span className="text-gray-200 font-mono">{comfyVersion.hash || '…'}</span>
                                        {comfyVersion.date && <span className="text-gray-400">{comfyVersion.date}</span>}
                                    </>
                                )}
                            </span>
                        </div>
                    </div>

                    {/* Right: Controls */}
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
                                <Cpu size={16} /> CPU
                            </button>
                            <button
                                onClick={() => !isRunning && handleModeToggle(RunMode.GPU)}
                                aria-pressed={mode === RunMode.GPU}
                                title={isRunning ? t('dashboard.modeLocked') : t('dashboard.runMode')}
                                className={`ui-segment-option ${mode === RunMode.GPU ? 'is-selected' : ''} ${isRunning ? 'opacity-60 cursor-not-allowed' : ''}`}
                            >
                                <Zap size={16} /> GPU
                            </button>
                        </div>

                        {/* Separator */}
                        <div className="h-10 w-px bg-gray-700"></div>

                        {/* Status & Action */}
                        <div className="flex items-center gap-4">
                            <div className="text-right">
                                <div className="text-xs text-gray-400 uppercase tracking-wider font-semibold">{t('dashboard.status')}</div>
                                <div className={`font-bold transition-colors duration-150 ${status === AppStatus.RUNNING ? 'text-green-400' :
                                    status === AppStatus.STARTING ? 'text-yellow-400' : status === AppStatus.STOPPING ? 'text-yellow-400' : 'text-gray-400'
                                    }`}>
                                    {status === AppStatus.RUNNING ? t('dashboard.running') :
                                        status === AppStatus.STARTING ? t('dashboard.starting') :
                                        status === AppStatus.STOPPING ? t('dashboard.stopping') : t('dashboard.stopped')}
                                </div>
                            </div>

                            <button
                                onClick={isRunning ? onStop : onStart}
                                title={isRunning ? t('dashboard.stop') : t('dashboard.start')}
                                aria-label={isRunning ? t('dashboard.stop') : t('dashboard.start')}
                                className={`w-16 h-16 rounded-full flex items-center justify-center shadow-lg transition-[background-color,transform] duration-150 hover:scale-105 active:scale-95 ${isRunning
                                    ? 'bg-red-500 hover:bg-red-600 text-white shadow-red-500/30'
                                    : 'bg-green-500 hover:bg-green-600 text-white shadow-green-500/30'
                                    }`}
                            >
                                {isRunning ? <Square fill="currentColor" size={24} /> : <Play fill="currentColor" size={24} className="ml-1" />}
                            </button>
                        </div>
                    </div>

                </div>
            </div>
        </div>
    );
};

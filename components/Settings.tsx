import React, { useState, useEffect, useRef } from 'react';
import { AppSettings, EnvironmentInfo } from '../types';
import { Folder, RefreshCw, CheckCircle2, SlidersHorizontal, Cpu } from 'lucide-react';
import { useTranslation } from '../i18n';
import { EnvManager } from './EnvManager';
import { LaunchPreset, EMPTY_PRESET } from '../services/launchPreset';
import { LaunchPresetPanel } from './SettingsPanels';
import { SettingsGeneralTab } from './SettingsGeneralTab';
import { errorMessage } from '../services/errorText';

interface SettingsProps {
    settings: AppSettings;
    onSave: (settings: AppSettings) => void;
    onEnvChanged?: () => void;
}

// Two tabs: "Environment" owns everything about the active install (roster,
// paths, launch args); "General" stacks the remaining sections — language,
// accelerator mirrors, model sharing, proxy — as one scrollable page with
// section headers, the same pattern the Environment tab uses internally.
const TABS = [
    { id: 'general', labelKey: 'settings.tabGeneral', icon: SlidersHorizontal },
    { id: 'environment', labelKey: 'settings.tabEnvironment', icon: Cpu }
] as const;

type SettingsTab = (typeof TABS)[number]['id'];

const TAB_KEY = 'launcher_settings_tab';

export const Settings: React.FC<SettingsProps> = ({ settings, onSave, onEnvChanged }) => {
    const { t } = useTranslation();

    const [tab, setTab] = useState<SettingsTab>(() => {
        const saved = localStorage.getItem(TAB_KEY);
        return TABS.some((item) => item.id === saved) ? (saved as SettingsTab) : 'general';
    });
    useEffect(() => {
        localStorage.setItem(TAB_KEY, tab);
    }, [tab]);

    const [formData, setFormData] = useState<AppSettings>(settings);
    const [symlinkStatus, setSymlinkStatus] = useState<string>('');
    const [envInfo, setEnvInfo] = useState<EnvironmentInfo | null>(null);
    const [savedAt, setSavedAt] = useState<number | null>(null);
    const [detecting, setDetecting] = useState(false);
    const [testingToken, setTestingToken] = useState(false);
    // The stored window-close behaviour (main owns persistence).
    const [closeAction, setCloseAction] = useState<'ask' | 'tray' | 'quit'>('ask');
    useEffect(() => {
        if (!window.electronAPI?.getCloseAction) return;
        window.electronAPI
            .getCloseAction()
            .then((value) => {
                if (value === 'tray' || value === 'quit' || value === 'ask') setCloseAction(value);
            })
            .catch(() => {
                /* demo mode keeps ask */
            });
    }, []);
    const [envNotice, setEnvNotice] = useState<{ text: string; tone?: string } | null>(null);
    // Token-test feedback belongs next to the test button: the shared
    // envNotice renders at the top of the tab, far below the fold here.
    const [tokenNotice, setTokenNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
    useEffect(() => {
        if (!envNotice) return;
        const timer = window.setTimeout(() => setEnvNotice(null), 4000);
        return () => window.clearTimeout(timer);
    }, [envNotice]);

    // Sync formData with settings prop when it changes
    useEffect(() => {
        setFormData(settings);
    }, [settings]);

    // Refresh detected environment whenever the relevant paths change.
    // Debounced: every keystroke used to trigger a filesystem scan.
    const detectFormRef = useRef(formData);
    detectFormRef.current = formData;
    useEffect(() => {
        let cancelled = false;
        const timer = window.setTimeout(async () => {
            if (!window.electronAPI?.getEnvironmentInfo) return;
            setDetecting(true);
            try {
                const info = await window.electronAPI.getEnvironmentInfo(detectFormRef.current);
                if (!cancelled) setEnvInfo(info);
            } catch (error: unknown) {
                console.error('Failed to detect environment:', error);
            } finally {
                if (!cancelled) setDetecting(false);
            }
        }, 400);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [formData.comfyDir, formData.pythonPath, formData.gitPath]);

    // Persist the form (debounced) and show a short "saved" acknowledgement.
    const firstRender = useRef(true);
    // Track the latest form and the last value actually handed to onSave, plus a
    // stable onSave ref. Settings is a lazy tab that unmounts on switch, so a
    // pending debounce would be cancelled and edits typed <400ms before leaving
    // would silently vanish. The unmount flush below commits them.
    const latestRef = useRef(formData);
    latestRef.current = formData;
    const savedRef = useRef(formData);
    const onSaveRef = useRef(onSave);
    onSaveRef.current = onSave;
    useEffect(() => {
        if (firstRender.current) {
            firstRender.current = false;
            savedRef.current = formData;
            return;
        }
        const timer = window.setTimeout(() => {
            onSaveRef.current(latestRef.current);
            savedRef.current = latestRef.current;
            setSavedAt(Date.now());
        }, 400);
        return () => window.clearTimeout(timer);
    }, [formData]);
    // Commit any still-pending edit when the tab unmounts (page switch).
    useEffect(
        () => () => {
            if (latestRef.current !== savedRef.current) onSaveRef.current(latestRef.current);
        },
        []
    );

    useEffect(() => {
        if (!savedAt) return;
        const timer = window.setTimeout(() => setSavedAt(null), 2000);
        return () => window.clearTimeout(timer);
    }, [savedAt]);

    const handleChange = (field: keyof AppSettings, value: string | boolean | LaunchPreset | null) => {
        setFormData((prev) => ({ ...prev, [field]: value }));
    };

    const handleSelectFile = async (field: 'pythonPath' | 'gitPath') => {
        if (window.electronAPI) {
            const filters =
                field === 'pythonPath'
                    ? [{ name: 'python.exe', extensions: ['exe'] }]
                    : [{ name: 'git.exe', extensions: ['exe'] }];

            const path = await window.electronAPI.selectFile(filters);
            if (path) {
                handleChange(field, path);
            }
        } else {
            alert(t('settings.messages.demoSelectFile'));
        }
    };

    const handleSelectDir = async (field: keyof AppSettings) => {
        if (window.electronAPI) {
            const path = await window.electronAPI.selectDirectory();
            if (path) {
                handleChange(field, path);
            }
        } else {
            alert(t('settings.messages.demoSelectDir'));
        }
    };

    const handleCreateSymlink = async () => {
        if (!formData.modelsPath) {
            alert(t('settings.messages.selectModelDirFirst'));
            return;
        }

        if (window.electronAPI) {
            try {
                setSymlinkStatus(t('settings.messages.creatingSymlink'));
                const result = await window.electronAPI.createModelSymlink(formData.modelsPath);

                if (result.success) {
                    setSymlinkStatus(t(result.message));
                    setTimeout(() => setSymlinkStatus(''), 4000);
                } else {
                    const extraInfo = result.error ? ' ' + result.error : '';
                    setSymlinkStatus(t(result.message) + extraInfo);
                }
            } catch (error: unknown) {
                setSymlinkStatus(t('settings.messages.createSymlinkFailed') + errorMessage(error));
            }
        } else {
            alert(t('settings.messages.demoCreateSymlink'));
        }
    };

    const detectEnvironment = async () => {
        if (!window.electronAPI?.getEnvironmentInfo) return;
        setDetecting(true);
        try {
            const info = await window.electronAPI.getEnvironmentInfo(formData);
            setEnvInfo(info);
        } catch (error: unknown) {
            console.error(error);
        } finally {
            setDetecting(false);
        }
    };

    const layoutLabel = envInfo
        ? t(
              envInfo.layout === 'desktop'
                  ? 'settings.layoutDesktop'
                  : envInfo.layout === 'portable'
                    ? 'settings.layoutPortable'
                    : envInfo.layout === 'huishi'
                      ? 'settings.layoutHuishi'
                      : 'settings.layoutUnknown'
          )
        : t('common.loading');

    // Sliding thumb of the tab rail, measured like the maintenance page.
    const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const [thumb, setThumb] = useState({ left: 0, width: 0 });
    useEffect(() => {
        const measure = () => {
            const index = TABS.findIndex((item) => item.id === tab);
            const element = tabRefs.current[index];
            if (element) setThumb({ left: element.offsetLeft, width: element.offsetWidth });
        };
        measure();
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
    }, [tab]);

    return (
        <div className="h-full flex flex-col overflow-hidden">
            <div className="w-full flex-1 min-h-0 overflow-y-auto scrollbar-default">
                {/* Page header with save acknowledgement */}
                <div className="sticky top-0 z-10 px-6 py-1.5 bg-surface-page/90 backdrop-blur flex items-center justify-between">
                    <h1 className="ui-page-title">{t('settings.title')}</h1>
                    <span
                        className={`text-xs flex items-center gap-1.5 transition-opacity duration-150 ${savedAt ? 'opacity-100 text-statusSuccess' : 'opacity-0'}`}
                        aria-live="polite"
                    >
                        <CheckCircle2 size={13} />
                        {t('settings.saved')}
                    </span>
                </div>

                <div className="px-6 pb-4 ui-compact">
                    {/* Tab rail */}
                    <div className="mt-1 ui-tabs" role="tablist" aria-label={t('settings.title')}>
                        <span
                            aria-hidden
                            className="ui-tab-thumb"
                            style={
                                {
                                    '--tab-left': `${thumb.left}px`,
                                    '--tab-width': `${thumb.width}px`,
                                    opacity: thumb.width ? 1 : 0
                                } as React.CSSProperties
                            }
                        />
                        {TABS.map((item, index) => {
                            const Icon = item.icon;
                            return (
                                <button
                                    key={item.id}
                                    role="tab"
                                    aria-selected={tab === item.id}
                                    ref={(element) => {
                                        tabRefs.current[index] = element;
                                    }}
                                    onClick={() => setTab(item.id)}
                                    className={`ui-tab ${tab === item.id ? 'is-active' : ''}`}
                                >
                                    <Icon size={14} />
                                    {t(item.labelKey)}
                                </button>
                            );
                        })}
                    </div>

                    {/* TAB: GENERAL — language, mirrors, sharing and proxy in one
                        stacked page. The language picker used to live in the rail
                        as an EN/中文 toggle; three locales no longer fit there. */}
                    {tab === 'general' && (
                        <SettingsGeneralTab
                            formData={formData}
                            setFormData={setFormData}
                            handleChange={handleChange}
                            handleSelectDir={handleSelectDir}
                            handleCreateSymlink={handleCreateSymlink}
                            symlinkStatus={symlinkStatus}
                            envNotice={envNotice}
                            setEnvNotice={setEnvNotice}
                            tokenNotice={tokenNotice}
                            setTokenNotice={setTokenNotice}
                            testingToken={testingToken}
                            setTestingToken={setTestingToken}
                            closeAction={closeAction}
                            setCloseAction={setCloseAction}
                            onSave={onSave}
                        />
                    )}

                    {/* Single column, compact rows: one screen at the default
                        window, no split rails. */}
                    {tab === 'environment' && (
                        <section className="mt-2.5 animate-fade-in">
                            <h2 className="ui-section-title flex items-center gap-2 min-w-0">
                                <span className="shrink-0">{t('settings.environments')}</span>
                                <span className="truncate text-xs font-normal text-ink-faint">
                                    {t('settings.environmentsDesc')}
                                </span>
                            </h2>
                            <div className="ui-panel px-5 py-3">
                                {envNotice && (
                                    <div
                                        className={`mb-2.5 rounded-lg px-3 py-2 text-xs ${envNotice.tone === 'error' ? 'bg-red-600/10 text-statusWarning' : envNotice.tone === 'success' ? 'bg-green-600/10 text-statusSuccess' : 'bg-surface-inset text-ink-muted'}`}
                                    >
                                        {envNotice.text}
                                    </div>
                                )}
                                {/* Scrolling lives inside EnvManager (list only,
                                    the add button stays visible). */}
                                <EnvManager
                                    activeEnvId={settings.activeEnvId || ''}
                                    onEnvChanged={() => {
                                        onEnvChanged?.();
                                    }}
                                    notify={(text, tone) => setEnvNotice({ text, tone })}
                                />
                            </div>

                            <h2 className="ui-section-title mt-3 flex items-center gap-2 min-w-0">
                                <span className="shrink-0">{t('settings.envSettings')}</span>
                                <span className="truncate text-xs font-normal text-ink-faint">
                                    {t('settings.envEditingActiveHint')}
                                </span>
                            </h2>
                            <div className="ui-panel">
                                <div className="ui-row">
                                    <div className="ui-row-label">
                                        <div className="ui-row-title">{t('settings.comfyDir')}</div>
                                        <div className="ui-row-desc">{t('settings.comfyDirDesc')}</div>
                                    </div>
                                    <div className="ui-row-control">
                                        <input
                                            type="text"
                                            value={formData.comfyDir || ''}
                                            onChange={(e) => handleChange('comfyDir', e.target.value)}
                                            className="ui-field"
                                            placeholder="D:\Comfy-Desktop\ComfyUI-Installs\ComfyUI"
                                            aria-label={t('settings.comfyDir')}
                                        />
                                        <button
                                            type="button"
                                            onClick={() => handleSelectDir('comfyDir')}
                                            className="ui-icon-btn"
                                            title={t('settings.comfyDir')}
                                            data-tip-placement="top"
                                            aria-label={t('settings.comfyDir')}
                                        >
                                            <Folder size={16} />
                                        </button>
                                    </div>
                                </div>

                                <div className="ui-row ui-row-stack items-start">
                                    <div className="ui-row-label">
                                        <div className="ui-row-title">{t('settings.envDetection')}</div>
                                    </div>
                                    <div className="ui-row-control items-start">
                                        {/* Stacked full-width readout (see
                                            .ui-row-stack): four lines with a
                                            leading icon each, and the value
                                            column wide enough to show whole
                                            paths instead of truncating them. */}
                                        <div className="min-w-0 flex-1 space-y-0.5 text-xs tabular-nums">
                                            <div className="flex items-center gap-2">
                                                <Folder size={13} className="shrink-0 text-ink-faint" />
                                                <span className="w-36 shrink-0 truncate text-ink-muted">
                                                    {t('settings.comfyDir')}
                                                </span>
                                                <span
                                                    className="min-w-0 truncate text-ink"
                                                    title={envInfo?.comfyDir || ''}
                                                >
                                                    {envInfo?.comfyDir || t('common.loading')}
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <Folder size={13} className="shrink-0 text-ink-faint" />
                                                <span className="w-36 shrink-0 truncate text-ink-muted">
                                                    {t('settings.layout')}
                                                </span>
                                                <span className="min-w-0 truncate text-ink">
                                                    {layoutLabel}
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <Folder size={13} className="shrink-0 text-ink-faint" />
                                                <span className="w-36 shrink-0 truncate text-ink-muted">
                                                    Python
                                                    {envInfo
                                                        ? ` (${t(`settings.source.${envInfo.pythonSource}`)})`
                                                        : ''}
                                                </span>
                                                <span
                                                    className="min-w-0 truncate text-ink"
                                                    title={envInfo?.python || ''}
                                                >
                                                    {envInfo?.python || t('common.loading')}
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <Folder size={13} className="shrink-0 text-ink-faint" />
                                                <span className="w-36 shrink-0 truncate text-ink-muted">
                                                    Git
                                                    {envInfo
                                                        ? ` (${t(`settings.source.${envInfo.gitSource}`)})`
                                                        : ''}
                                                </span>
                                                <span
                                                    className="min-w-0 truncate text-ink"
                                                    title={envInfo?.git || ''}
                                                >
                                                    {envInfo?.git || t('common.loading')}
                                                </span>
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={detectEnvironment}
                                            disabled={detecting}
                                            className="ui-icon-btn shrink-0"
                                            title={t('settings.refreshDetection')}
                                            data-tip-placement="top"
                                            aria-label={t('settings.refreshDetection')}
                                        >
                                            <RefreshCw
                                                size={14}
                                                className={detecting ? 'animate-spin' : ''}
                                            />
                                        </button>
                                    </div>
                                </div>

                                <div className="ui-row">
                                    <div className="ui-row-label">
                                        <div className="ui-row-title">{t('settings.pythonPath')}</div>
                                        <div className="ui-row-desc">{t('settings.pythonPathDesc')}</div>
                                    </div>
                                    <div className="ui-row-control">
                                        <input
                                            type="text"
                                            value={formData.pythonPath}
                                            onChange={(e) => handleChange('pythonPath', e.target.value)}
                                            className="ui-field"
                                            placeholder=""
                                            aria-label={t('settings.pythonPath')}
                                        />
                                        <button
                                            type="button"
                                            onClick={() => handleSelectFile('pythonPath')}
                                            className="ui-icon-btn"
                                            title={t('settings.pythonPath')}
                                            data-tip-placement="top"
                                            aria-label={t('settings.pythonPath')}
                                        >
                                            <Folder size={16} />
                                        </button>
                                    </div>
                                </div>

                                <div className="ui-row">
                                    <div className="ui-row-label">
                                        <div className="ui-row-title">{t('settings.gitPathOverride')}</div>
                                        <div className="ui-row-desc">{t('settings.gitPathDesc')}</div>
                                    </div>
                                    <div className="ui-row-control">
                                        <input
                                            type="text"
                                            value={formData.gitPath}
                                            onChange={(e) => handleChange('gitPath', e.target.value)}
                                            className="ui-field"
                                            placeholder=""
                                            aria-label={t('settings.gitPathOverride')}
                                        />
                                        <button
                                            type="button"
                                            onClick={() => handleSelectFile('gitPath')}
                                            className="ui-icon-btn"
                                            title={t('settings.gitPathOverride')}
                                            data-tip-placement="top"
                                            aria-label={t('settings.gitPathOverride')}
                                        >
                                            <Folder size={16} />
                                        </button>
                                    </div>
                                </div>
                            </div>

                            {/* Launch args belong with the environment they
                                start, so they sit right under its paths. */}
                            <h2 className="ui-section-title mt-3">{t('settings.launchArgs')}</h2>
                            <div className="ui-panel">
                                <div className="ui-row">
                                    <div className="ui-row-label">
                                        <div className="ui-row-title">{t('settings.customArgs')}</div>
                                        <div className="ui-row-desc">{t('settings.customArgsDesc')}</div>
                                    </div>
                                    <div className="ui-row-control">
                                        <input
                                            type="text"
                                            value={formData.customArgs}
                                            onChange={(e) => handleChange('customArgs', e.target.value)}
                                            className="ui-field tabular-nums"
                                            placeholder={t('settings.customArgsDesc')}
                                            aria-label={t('settings.customArgs')}
                                        />
                                    </div>
                                </div>
                                <LaunchPresetPanel
                                    preset={formData.launchPreset ?? EMPTY_PRESET}
                                    customArgs={formData.customArgs}
                                    onChange={(next) => handleChange('launchPreset', next)}
                                />
                            </div>
                        </section>
                    )}
                </div>
            </div>
        </div>
    );
};

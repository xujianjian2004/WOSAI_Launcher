import React, { useState, useEffect, useRef } from 'react';
import { AppSettings, EnvironmentInfo } from '../types';
import { Folder, Link, RefreshCw, CheckCircle2, FolderOpen } from 'lucide-react';
import { useTranslation } from '../i18n';
import { useTheme } from '../ThemeContext';
import { THEMES, ThemeId } from '../services/theme';
import { PSBridgeSettings } from './PSBridgeSettings';
import { PYPI_MIRRORS } from '../services/mirrorSources';

interface SettingsProps {
    settings: AppSettings;
    onSave: (settings: AppSettings) => void;
    onViewLogs?: () => void;
}

export const Settings: React.FC<SettingsProps> = ({ settings, onSave, onViewLogs }) => {
    const { t } = useTranslation();
    const { mode, themeId, setMode, setThemeId, resetTheme } = useTheme();
    const [formData, setFormData] = useState<AppSettings>(settings);
    const [symlinkStatus, setSymlinkStatus] = useState<string>('');
    const [envInfo, setEnvInfo] = useState<EnvironmentInfo | null>(null);
    const [savedAt, setSavedAt] = useState<number | null>(null);
    const [detecting, setDetecting] = useState(false);

    // Sync formData with settings prop when it changes
    useEffect(() => {
        setFormData(settings);
    }, [settings]);

    // Refresh detected environment whenever the relevant paths change.
    // Debounced: every keystroke used to trigger a filesystem scan.
    useEffect(() => {
        let cancelled = false;
        const timer = window.setTimeout(async () => {
            if (!window.electronAPI?.getEnvironmentInfo) return;
            setDetecting(true);
            try {
                const info = await window.electronAPI.getEnvironmentInfo(formData);
                if (!cancelled) setEnvInfo(info);
            } catch (error) {
                console.error('Failed to detect environment:', error);
            } finally {
                if (!cancelled) setDetecting(false);
            }
        }, 400);
        return () => { cancelled = true; window.clearTimeout(timer); };
    }, [formData.comfyDir, formData.pythonPath, formData.gitPath]);

    // Persist the form (debounced) and show a short "saved" acknowledgement.
    const firstRender = useRef(true);
    useEffect(() => {
        if (firstRender.current) {
            firstRender.current = false;
            return;
        }
        const timer = window.setTimeout(() => {
            onSave(formData);
            setSavedAt(Date.now());
        }, 400);
        return () => window.clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [formData]);

    useEffect(() => {
        if (!savedAt) return;
        const timer = window.setTimeout(() => setSavedAt(null), 2000);
        return () => window.clearTimeout(timer);
    }, [savedAt]);

    const handleChange = (field: keyof AppSettings, value: string | boolean) => {
        setFormData(prev => ({ ...prev, [field]: value }));
    };

    const handleSelectFile = async (field: 'pythonPath' | 'gitPath') => {
        if (window.electronAPI) {
            const filters = field === 'pythonPath'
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
                    const extraInfo = result.error ? (' ' + result.error) : '';
                    setSymlinkStatus(t(result.message) + extraInfo);
                }
            } catch (error: any) {
                setSymlinkStatus(t('settings.messages.createSymlinkFailed') + error.message);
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
        } catch (error) {
            console.error(error);
        } finally {
            setDetecting(false);
        }
    };

    const layoutLabel = envInfo
        ? t(envInfo.layout === 'desktop' ? 'settings.layoutDesktop'
            : envInfo.layout === 'portable' ? 'settings.layoutPortable'
                : envInfo.layout === 'huishi' ? 'settings.layoutHuishi'
                    : 'settings.layoutUnknown')
        : t('common.loading');

    return (
        <div className="h-full overflow-y-auto scrollbar-default">
            <div className="w-full px-6 pb-8">
                {/* Page header with save acknowledgement */}
                <div className="sticky top-0 z-10 -mx-6 px-6 py-2 bg-gray-900/90 backdrop-blur flex items-center justify-between">
                    <h1 className="ui-page-title">{t('settings.title')}</h1>
                    <span
                        className={`text-xs flex items-center gap-1.5 transition-opacity duration-150 ${savedAt ? 'opacity-100 text-statusSuccess' : 'opacity-0'}`}
                        aria-live="polite"
                    >
                        <CheckCircle2 size={13} />
                        {t('settings.saved')}
                    </span>
                </div>

                {/* SECTION: APPEARANCE */}
                <section className="mt-4">
                    <h2 className="ui-section-title">{t('settings.appearance')}</h2>
                    <div className="ui-panel">
                        <div className="ui-row">
                            <div className="ui-row-label">
                                <div className="ui-row-title">{t('settings.appearanceMode')}</div>
                                <div className="ui-row-desc">{t('settings.appearanceModeDesc')}</div>
                            </div>
                            <div className="ui-row-control">
                                <div
                                    className="ui-segment"
                                    role="group"
                                    aria-label={t('settings.appearanceMode')}
                                    style={{ '--seg-index': mode === 'dark' ? 1 : 0 } as React.CSSProperties}
                                >
                                    <span aria-hidden="true" className="ui-segment-thumb" />
                                    {(['light', 'dark'] as const).map(item => (
                                        <button
                                            key={item}
                                            onClick={() => setMode(item)}
                                            aria-pressed={mode === item}
                                            className={`ui-segment-option ${mode === item ? 'is-selected' : ''}`}
                                        >
                                            {t(item === 'light' ? 'settings.modeLight' : 'settings.modeDark')}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>
                        <div className="ui-row">
                            <div className="ui-row-label">
                                <div className="ui-row-title">{t('settings.appearanceTheme')}</div>
                                <div className="ui-row-desc">{t('settings.appearanceThemeDesc')}</div>
                            </div>
                            <div className="ui-row-control">
                                <div className="grid w-full grid-cols-5 gap-2">
                                    {THEMES.map(theme => {
                                        const anchors = theme[mode];
                                        const active = themeId === theme.id;
                                        return (
                                            <button
                                                key={theme.id}
                                                onClick={() => setThemeId(theme.id as ThemeId)}
                                                aria-pressed={active}
                                                title={t(`themes.${theme.labelKey}`)}
                                                className={`group flex flex-col gap-1.5 rounded-lg border p-2 text-left transition-colors duration-150 ${active ? 'border-brand bg-brandSoft' : 'border-gray-700 hover:border-gray-600'}`}
                                            >
                                                <span className="flex h-9 w-full overflow-hidden rounded-md border border-black/20">
                                                    <span className="flex-1" style={{ background: anchors.page }} />
                                                    <span className="flex-1" style={{ background: anchors.card }} />
                                                    <span className="flex-1" style={{ background: anchors.brand }} />
                                                </span>
                                                <span className={`truncate text-[11px] ${active ? 'text-gray-100' : 'text-gray-400'}`}>
                                                    {t(`themes.${theme.labelKey}`)}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>
                        <div className="ui-row">
                            <div className="ui-row-label">
                                <div className="ui-row-title">{t('settings.appearanceReset')}</div>
                                <div className="ui-row-desc">{t('settings.appearanceResetDesc')}</div>
                            </div>
                            <div className="ui-row-control">
                                <button onClick={resetTheme} className="ui-btn-secondary px-3 py-1.5">
                                    {t('settings.appearanceResetAction')}
                                </button>
                            </div>
                        </div>
                    </div>
                </section>

                {/* SECTION: MODEL SHARING */}
                <section className="mt-4">
                    <h2 className="ui-section-title">{t('settings.modelSharing')}</h2>
                    <div className="ui-panel">
                        <div className="ui-row">
                            <div className="ui-row-label">
                                <div className="ui-row-title">
                                    <Link size={14} className="text-gray-400" />
                                    {t('settings.shareModelDir')}
                                </div>
                                <div className="ui-row-desc">{t('settings.shareModelDesc')}</div>
                            </div>
                            <div className="ui-row-control">
                                <input
                                    type="text"
                                    value={formData.modelsPath || ''}
                                    onChange={(e) => handleChange('modelsPath', e.target.value)}
                                    className="ui-field"
                                    placeholder=""
                                    aria-label={t('settings.shareModelDir')}
                                />
                                <button
                                    type="button"
                                    onClick={handleCreateSymlink}
                                    disabled={!formData.modelsPath}
                                    className="ui-btn-primary px-3 py-2 whitespace-nowrap"
                                    title={t('settings.symlink')}
                                >
                                    <Link size={14} />
                                    {t('settings.symlink')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleSelectDir('modelsPath')}
                                    className="ui-icon-btn"
                                    title={t('settings.shareModelDir')}
                                    aria-label={t('settings.shareModelDir')}
                                >
                                    <Folder size={16} />
                                </button>
                            </div>
                        </div>
                        {symlinkStatus && (
                            <div className="px-5 pb-4 -mt-1 text-sm text-gray-300">{symlinkStatus}</div>
                        )}
                    </div>
                </section>

                {/* SECTION: LAUNCH ARGS */}
                <section className="mt-8">
                    <h2 className="ui-section-title">{t('settings.launchArgs')}</h2>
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
                                    className="ui-field font-mono"
                                    placeholder={t('settings.customArgsDesc')}
                                    aria-label={t('settings.customArgs')}
                                />
                            </div>
                        </div>
                    </div>
                </section>

                {/* SECTION: ENVIRONMENT */}
                <section className="mt-8">
                    <h2 className="ui-section-title">{t('settings.envSettings')}</h2>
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
                                    aria-label={t('settings.comfyDir')}
                                >
                                    <Folder size={16} />
                                </button>
                            </div>
                        </div>

                        <div className="ui-row items-start">
                            <div className="ui-row-label">
                                <div className="ui-row-title">{t('settings.envDetection')}</div>
                                <div className="ui-row-desc">{t('settings.envDetectionDesc')}</div>
                            </div>
                            <div className="ui-row-control flex-col items-stretch">
                                <div className="text-xs font-mono space-y-1">
                                    <div className="truncate" title={envInfo?.comfyDir || ''}>
                                        <span className="text-gray-400">{t('settings.comfyDir')}: </span>
                                        <span className="text-gray-200">{envInfo?.comfyDir || t('common.loading')}</span>
                                    </div>
                                    <div className="truncate">
                                        <span className="text-gray-400">{t('settings.layout')}: </span>
                                        <span className="text-gray-200">{layoutLabel}</span>
                                    </div>
                                    <div className="truncate" title={envInfo?.python || ''}>
                                        <span className="text-gray-400">Python ({envInfo ? t(`settings.source.${envInfo.pythonSource}`) : ''}): </span>
                                        <span className="text-gray-200">{envInfo?.python || t('common.loading')}</span>
                                    </div>
                                    <div className="truncate" title={envInfo?.git || ''}>
                                        <span className="text-gray-400">Git ({envInfo ? t(`settings.source.${envInfo.gitSource}`) : ''}): </span>
                                        <span className="text-gray-200">{envInfo?.git || t('common.loading')}</span>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={detectEnvironment}
                                    disabled={detecting}
                                    className="ui-btn-secondary self-end px-3 py-1.5 text-xs"
                                    title={t('settings.refreshDetection')}
                                >
                                    <RefreshCw size={13} className={detecting ? 'animate-spin' : ''} />
                                    {t('settings.refreshDetection')}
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
                                    aria-label={t('settings.gitPathOverride')}
                                >
                                    <Folder size={16} />
                                </button>
                            </div>
                        </div>
                    </div>
                </section>

                {/* SECTION: NETWORK */}
                <section className="mt-8">
                    <h2 className="ui-section-title">{t('settings.networkSettings')}</h2>
                    <div className="ui-panel">
                        <div className="ui-row">
                            <div className="ui-row-label">
                                <div className="ui-row-title">{t('settings.gitMirror')}</div>
                                <div className="ui-row-desc">{t('settings.gitMirrorDesc')}</div>
                            </div>
                            <div className="ui-row-control">
                                <div className={`flex-1 text-sm font-mono truncate ${formData.useGithubMirror ? 'text-gray-200' : 'text-gray-400'}`}>
                                    {formData.useGithubMirror ? 'https://ghproxy.net/' : t('settings.directMode')}
                                </div>
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={!!formData.useGithubMirror}
                                    aria-label={t('settings.gitMirror')}
                                    onClick={() => {
                                        const checked = !formData.useGithubMirror;
                                        setFormData({
                                            ...formData,
                                            useGithubMirror: checked,
                                            useGitHubProxy: checked,
                                            githubMirrorUrl: 'https://ghproxy.net/'
                                        });
                                    }}
                                    className="ui-toggle"
                                />
                            </div>
                        </div>

                        <div className="ui-row">
                            <div className="ui-row-label">
                                <div className="ui-row-title">{t('settings.pypiMirror')}</div>
                                <div className="ui-row-desc">{t('settings.pypiMirrorDesc')}</div>
                            </div>
                            <div className="ui-row-control">
                                <select
                                    value={PYPI_MIRRORS.some(m => m.value === formData.pypiMirrorUrl)
                                        ? formData.pypiMirrorUrl
                                        : PYPI_MIRRORS[0].value}
                                    onChange={(e) => handleChange('pypiMirrorUrl', e.target.value)}
                                    disabled={!formData.usePypiMirror}
                                    className="ui-field cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                                    aria-label={t('settings.pypiMirror')}
                                >
                                    {PYPI_MIRRORS.map(mirror => (
                                        <option key={mirror.value} value={mirror.value} className="bg-gray-800 text-gray-200">
                                            {mirror.label}
                                        </option>
                                    ))}
                                </select>
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={!!formData.usePypiMirror}
                                    aria-label={t('settings.pypiMirror')}
                                    onClick={() => handleChange('usePypiMirror', !formData.usePypiMirror)}
                                    className="ui-toggle"
                                />
                            </div>
                        </div>

                        <div className="ui-row">
                            <div className="ui-row-label">
                                <div className="ui-row-title">{t('settings.hfMirror')}</div>
                                <div className="ui-row-desc">{t('settings.hfMirrorDesc')}</div>
                            </div>
                            <div className="ui-row-control">
                                <div className={`flex-1 text-sm font-mono truncate ${formData.useHfMirror ? 'text-gray-200' : 'text-gray-400'}`}>
                                    {formData.useHfMirror ? 'https://hf-mirror.com' : t('settings.directMode')}
                                </div>
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={!!formData.useHfMirror}
                                    aria-label={t('settings.hfMirror')}
                                    onClick={() => {
                                        const checked = !formData.useHfMirror;
                                        setFormData({
                                            ...formData,
                                            useHfMirror: checked,
                                            hfMirrorUrl: 'https://hf-mirror.com'
                                        });
                                    }}
                                    className="ui-toggle"
                                />
                            </div>
                        </div>
                    </div>
                </section>

                <PSBridgeSettings settings={formData} onViewLogs={onViewLogs} />
            </div>
        </div>
    );
};

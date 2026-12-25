import React from 'react';
import { Folder, Link, RefreshCw, Check, CircleAlert, Globe, Download, Upload } from 'lucide-react';
import { AppSettings } from '../types';
import { useTranslation, Language } from '../i18n';
import { PYPI_MIRRORS } from '../services/mirrorSources';
import { testGitHubToken } from '../services/githubService';
import { HotkeyField } from './SettingsPanels';
import { errorMessage } from '../services/errorText';

export const SettingsGeneralTab: React.FC<{
    formData: AppSettings;
    setFormData: React.Dispatch<React.SetStateAction<AppSettings>>;
    handleChange: (
        field: keyof AppSettings,
        value: string | boolean | import('../services/launchPreset').LaunchPreset | null
    ) => void;
    handleSelectDir: (field: keyof AppSettings) => void;
    handleCreateSymlink: () => void;
    symlinkStatus: string;
    envNotice: { text: string; tone?: string } | null;
    setEnvNotice: React.Dispatch<React.SetStateAction<{ text: string; tone?: string } | null>>;
    tokenNotice: { text: string; tone: 'success' | 'error' } | null;
    setTokenNotice: React.Dispatch<React.SetStateAction<{ text: string; tone: 'success' | 'error' } | null>>;
    testingToken: boolean;
    setTestingToken: React.Dispatch<React.SetStateAction<boolean>>;
    closeAction: 'ask' | 'tray' | 'quit';
    setCloseAction: React.Dispatch<React.SetStateAction<'ask' | 'tray' | 'quit'>>;
    onSave: (settings: AppSettings) => void;
}> = ({
    formData,
    setFormData,
    handleChange,
    handleSelectDir,
    handleCreateSymlink,
    symlinkStatus,
    envNotice,
    setEnvNotice,
    tokenNotice,
    setTokenNotice,
    testingToken,
    setTestingToken,
    closeAction,
    setCloseAction,
    onSave
}) => {
    const { t, language, setLanguage } = useTranslation();
    return (
        <>
            <section className="mt-3 animate-fade-in">
                <h2 className="ui-section-title">{t('settings.interfaceSettings')}</h2>
                <div className="ui-panel">
                    {/* Same card-picker pattern as the theme page's
                                    render-mode control: icon + name + selected
                                    check, one click to switch. Each language
                                    names itself, so a reader in the wrong locale
                                    still recognises their own. */}
                    <div className="flex flex-wrap gap-3 px-5 py-2.5">
                        {(
                            [
                                { id: 'zh', name: '简体中文' },
                                { id: 'zh-TW', name: '繁體中文' },
                                { id: 'en', name: 'English' }
                            ] as Array<{ id: Language; name: string }>
                        ).map((lang) => {
                            const active = language === lang.id;
                            return (
                                <button
                                    key={lang.id}
                                    type="button"
                                    onClick={() => setLanguage(lang.id)}
                                    aria-pressed={active}
                                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors duration-150 ${active ? 'border-brand bg-brandSoft' : 'border-line hover:bg-surface-card/60'}`}
                                >
                                    <Globe
                                        size={14}
                                        className={`shrink-0 ${active ? 'text-brand' : 'text-ink-muted'}`}
                                    />
                                    <span
                                        className={`min-w-0 flex-1 truncate text-[13px] font-medium ${active ? 'text-ink-bright' : 'text-ink'}`}
                                    >
                                        {lang.name}
                                    </span>
                                    {active && <Check size={13} className="shrink-0 text-brand" />}
                                </button>
                            );
                        })}
                    </div>
                </div>
            </section>
            {/* One shared notice line for the whole General tab (token tests,
                export/import results). */}
            {envNotice && (
                <div
                    className={`mt-3 rounded-lg px-3 py-2 text-xs animate-fade-in ${envNotice.tone === 'error' ? 'bg-red-600/10 text-statusWarning' : envNotice.tone === 'success' ? 'bg-green-600/10 text-statusSuccess' : 'bg-surface-inset text-ink-muted'}`}
                >
                    {envNotice.text}
                </div>
            )}
            <section className="mt-3 animate-fade-in">
                <h2 className="ui-section-title">{t('settings.networkSettings')}</h2>
                <div className="ui-panel">
                    <div className="ui-row">
                        <div className="ui-row-label">
                            <div className="ui-row-title">{t('settings.gitMirror')}</div>
                            <div className="ui-row-desc">{t('settings.gitMirrorDesc')}</div>
                        </div>
                        <div className="ui-row-control">
                            <div
                                className={`flex-1 text-sm tabular-nums truncate ${formData.useGithubMirror ? 'text-ink' : 'text-ink-muted'}`}
                                title={
                                    formData.useGithubMirror
                                        ? 'https://ghproxy.net/'
                                        : t('settings.directMode')
                                }
                            >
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

                    {/* A token lifts the anonymous API rate limit that
                                    otherwise freezes the version list for ~1h. */}
                    <div className="ui-row">
                        <div className="ui-row-label">
                            <div className="ui-row-title">{t('settings.githubToken')}</div>
                            <div className="ui-row-desc">{t('settings.githubTokenDesc')}</div>
                        </div>
                        <div className="ui-row-control flex-wrap">
                            <input
                                type="password"
                                value={formData.githubToken || ''}
                                onChange={(e) => {
                                    handleChange('githubToken', e.target.value);
                                    setTokenNotice(null);
                                }}
                                placeholder={t('settings.githubTokenPlaceholder')}
                                className="ui-field flex-1 min-w-0"
                                aria-label={t('settings.githubToken')}
                            />
                            <button
                                type="button"
                                disabled={testingToken}
                                onClick={async () => {
                                    setTestingToken(true);
                                    try {
                                        const res = await testGitHubToken(formData.githubToken || '');
                                        setTokenNotice(
                                            res.ok
                                                ? {
                                                      tone: 'success',
                                                      text: res.configured
                                                          ? t('settings.githubTokenOk', {
                                                                limit: res.limit ?? 0
                                                            })
                                                          : t('settings.githubTokenAnon', {
                                                                limit: res.limit ?? 0
                                                            })
                                                  }
                                                : {
                                                      tone: 'error',
                                                      text: res.configured
                                                          ? t('settings.githubTokenBad', {
                                                                limit: res.limit ?? 0
                                                            })
                                                          : t('settings.githubTokenTestFailed', {
                                                                error: res.error || ''
                                                            })
                                                  }
                                        );
                                    } catch (error: unknown) {
                                        setTokenNotice({
                                            tone: 'error',
                                            text: t('settings.githubTokenTestFailed', {
                                                error: errorMessage(error)
                                            })
                                        });
                                    } finally {
                                        setTestingToken(false);
                                    }
                                }}
                                className="ui-btn-secondary px-3 py-1.5 shrink-0 disabled:opacity-60"
                            >
                                {testingToken ? (
                                    <RefreshCw size={12} className="animate-spin" />
                                ) : (
                                    <Check size={12} />
                                )}
                                {t('settings.githubTokenTest')}
                            </button>
                            {tokenNotice && (
                                <span
                                    className={`inline-flex w-full items-center gap-1.5 text-xs font-medium animate-fade-in ${tokenNotice.tone === 'success' ? 'text-statusSuccess' : 'text-statusDanger'}`}
                                >
                                    {tokenNotice.tone === 'success' ? (
                                        <Check
                                            size={12}
                                            strokeWidth={2.5}
                                            className="shrink-0"
                                            aria-hidden="true"
                                        />
                                    ) : (
                                        <CircleAlert
                                            size={12}
                                            strokeWidth={2.5}
                                            className="shrink-0"
                                            aria-hidden="true"
                                        />
                                    )}
                                    {tokenNotice.text}
                                </span>
                            )}
                        </div>
                    </div>

                    <div className="ui-row">
                        <div className="ui-row-label">
                            <div className="ui-row-title">{t('settings.pypiMirror')}</div>
                            <div className="ui-row-desc">{t('settings.pypiMirrorDesc')}</div>
                        </div>
                        <div className="ui-row-control">
                            <select
                                value={
                                    PYPI_MIRRORS.some((m) => m.value === formData.pypiMirrorUrl)
                                        ? formData.pypiMirrorUrl
                                        : PYPI_MIRRORS[0].value
                                }
                                onChange={(e) => handleChange('pypiMirrorUrl', e.target.value)}
                                disabled={!formData.usePypiMirror}
                                className="ui-field cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                                aria-label={t('settings.pypiMirror')}
                            >
                                {PYPI_MIRRORS.map((mirror) => (
                                    <option
                                        key={mirror.value}
                                        value={mirror.value}
                                        className="bg-surface-card text-ink"
                                    >
                                        {t(mirror.labelKey)}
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
                            <div
                                className={`flex-1 text-sm tabular-nums truncate ${formData.useHfMirror ? 'text-ink' : 'text-ink-muted'}`}
                                title={
                                    formData.useHfMirror ? 'https://hf-mirror.com' : t('settings.directMode')
                                }
                            >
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

                {/* Power-user controls: model-share symlink and the
                                global HTTP proxy. */}
                <h2 className="ui-section-title mt-3">{t('settings.modelSharing')}</h2>
                <div className="ui-panel">
                    <div className="ui-row">
                        <div className="ui-row-label">
                            <div className="ui-row-title">
                                <Link size={14} className="text-ink-muted" />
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
                                data-tip-placement="top"
                            >
                                <Link size={14} />
                                {t('settings.symlink')}
                            </button>
                            <button
                                type="button"
                                onClick={() => handleSelectDir('modelsPath')}
                                className="ui-icon-btn"
                                title={t('settings.shareModelDir')}
                                data-tip-placement="top"
                                aria-label={t('settings.shareModelDir')}
                            >
                                <Folder size={16} />
                            </button>
                        </div>
                    </div>
                    {symlinkStatus && (
                        <div className="px-5 pb-4 -mt-1 text-sm text-ink-soft">{symlinkStatus}</div>
                    )}
                </div>

                <h2 className="ui-section-title mt-3">{t('settings.httpProxy')}</h2>
                <div className="ui-panel">
                    <div className="ui-row">
                        <div className="ui-row-label">
                            <div className="ui-row-title">{t('settings.httpProxy')}</div>
                            <div className="ui-row-desc">{t('settings.httpProxyDesc')}</div>
                        </div>
                        <div className="ui-row-control">
                            <input
                                type="text"
                                value={formData.proxyUrl || ''}
                                onChange={(e) => handleChange('proxyUrl', e.target.value)}
                                placeholder={t('settings.httpProxyPlaceholder')}
                                disabled={!formData.useProxy}
                                className="ui-field flex-1 font-mono text-xs"
                                aria-label={t('settings.httpProxy')}
                            />
                            <button
                                type="button"
                                role="switch"
                                aria-checked={!!formData.useProxy}
                                aria-label={t('settings.httpProxy')}
                                onClick={() => handleChange('useProxy', !formData.useProxy)}
                                className="ui-toggle"
                            />
                        </div>
                    </div>
                </div>
            </section>
            <section className="mt-3 animate-fade-in">
                <h2 className="ui-section-title">{t('settings.habits')}</h2>
                <div className="ui-panel">
                    <div className="ui-row">
                        <div className="ui-row-label">
                            <div className="ui-row-title">{t('settings.hotkeyToggle')}</div>
                            <div className="ui-row-desc">{t('settings.hotkeyToggleDesc')}</div>
                        </div>
                        <HotkeyField
                            label={t('settings.hotkeyToggle')}
                            value={formData.hotkeyToggleWindow || ''}
                            onChange={(v) => handleChange('hotkeyToggleWindow', v)}
                        />
                    </div>
                    <div className="ui-row">
                        <div className="ui-row-label">
                            <div className="ui-row-title">{t('settings.hotkeyStartStop')}</div>
                            <div className="ui-row-desc">{t('settings.hotkeyStartStopDesc')}</div>
                        </div>
                        <HotkeyField
                            label={t('settings.hotkeyStartStop')}
                            value={formData.hotkeyStartStop || ''}
                            onChange={(v) => handleChange('hotkeyStartStop', v)}
                        />
                    </div>
                    <div className="ui-row">
                        <div className="ui-row-label">
                            <div className="ui-row-title">{t('settings.closeAction')}</div>
                            <div className="ui-row-desc">{t('settings.closeActionDesc')}</div>
                        </div>
                        <div className="ui-row-control flex-wrap">
                            {(['ask', 'tray', 'quit'] as const).map((option) => (
                                <button
                                    key={option}
                                    type="button"
                                    onClick={() => {
                                        setCloseAction(option);
                                        // 'ask' is stored as "no remembered action" (cancel + rememberOnly)
                                        void window.electronAPI?.windowCloseAction?.({
                                            action: option === 'ask' ? 'cancel' : option,
                                            rememberOnly: true
                                        });
                                    }}
                                    className={`px-3 py-1.5 rounded-lg border text-xs transition-colors ${closeAction === option ? 'border-brand bg-brandSoft text-ink' : 'border-line text-ink-muted hover:bg-wash'}`}
                                >
                                    {t(`settings.closeActionOption.${option}`)}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            </section>
            <section className="mt-3 animate-fade-in">
                <h2 className="ui-section-title">{t('settings.portability')}</h2>
                <div className="ui-panel">
                    <div className="ui-row">
                        <div className="ui-row-label">
                            <div className="ui-row-title">{t('settings.portability')}</div>
                            <div className="ui-row-desc">{t('settings.portabilityDesc')}</div>
                        </div>
                        <div className="ui-row-control flex-wrap">
                            <button
                                type="button"
                                className="ui-btn-secondary px-3 py-1.5"
                                onClick={async () => {
                                    const res = await window.electronAPI?.exportSettings?.();
                                    if (res?.ok)
                                        setEnvNotice({
                                            text: t('settings.exportDone', { path: res.path || '' }),
                                            tone: 'success'
                                        });
                                    else if (res && !res.canceled)
                                        setEnvNotice({
                                            text: t('settings.importFailed', { error: res.message || '' }),
                                            tone: 'error'
                                        });
                                }}
                            >
                                <Download size={13} />
                                {t('settings.exportSettings')}
                            </button>
                            <button
                                type="button"
                                className="ui-btn-secondary px-3 py-1.5"
                                onClick={async () => {
                                    const res = await window.electronAPI?.importSettings?.();
                                    if (res?.ok && res.settings) {
                                        const merged = { ...formData, ...res.settings };
                                        setFormData(merged);
                                        onSave(merged);
                                        setEnvNotice({ text: t('settings.importDone'), tone: 'success' });
                                    } else if (res && !res.canceled) {
                                        setEnvNotice({
                                            text: t('settings.importFailed', { error: res.message || '' }),
                                            tone: 'error'
                                        });
                                    }
                                }}
                            >
                                <Upload size={13} />
                                {t('settings.importSettings')}
                            </button>
                        </div>
                    </div>
                </div>
            </section>
        </>
    );
};

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, FolderOpen, Loader2, RefreshCw } from 'lucide-react';
import { AppSettings, WosaiProgress, WosaiResult, WosaiStatus } from '../types';
import { useTranslation } from '../i18n';

const ERROR_CODES = new Set([
    'UNMANAGED_INSTALL',
    'LOCAL_CHANGES',
    'COMFY_RUNNING',
    'BUSY',
    'PYTHON_MISSING',
    'ENVIRONMENT_INVALID',
    'PATH_INVALID',
    'MIRROR_INVALID',
    'RATE_LIMITED',
    'DOWNLOAD_FAILED',
    'DOWNLOAD_TIMEOUT',
    'ARCHIVE_INVALID',
    'DATA_CONFLICT',
    'DEPENDENCY_FAILED',
    'VALIDATION_FAILED',
    'INSTALL_FAILED',
    'RECOVERY_REQUIRED',
    'PROCESS_CHECK_FAILED'
]);

export const WosaiSettings: React.FC<{ settings: AppSettings; onViewLogs?: () => void }> = ({
    settings,
    onViewLogs
}) => {
    const { t } = useTranslation();
    const [status, setStatus] = useState<WosaiStatus | null>(null);
    const [result, setResult] = useState<WosaiResult | null>(null);
    const [progress, setProgress] = useState<WosaiProgress | null>(null);
    const [updating, setUpdating] = useState(false);
    const mounted = useRef(false);
    const requestId = useRef(0);
    const available = Boolean(window.electronAPI?.getWosaiStatus);
    const busy = updating || status?.state === 'busy';

    const refresh = useCallback(async () => {
        if (!window.electronAPI?.getWosaiStatus) return;
        const id = ++requestId.current;
        try {
            const next = await window.electronAPI.getWosaiStatus();
            if (!mounted.current || id !== requestId.current) return;
            setStatus(next);
            if (next.progress) setProgress(next.progress);
            if (next.lastResult) setResult(next.lastResult);
        } catch (error) {
            if (mounted.current && id === requestId.current)
                setResult({ success: false, code: 'INSTALL_FAILED', message: String(error) });
        }
    }, []);

    useEffect(() => {
        mounted.current = true;
        const req = requestId;
        const unsubscribe = window.electronAPI?.onWosaiProgress?.((next) => {
            if (mounted.current) setProgress(next);
        });
        window.addEventListener('focus', refresh);
        return () => {
            mounted.current = false;
            req.current++;
            unsubscribe?.();
            window.removeEventListener('focus', refresh);
        };
    }, [refresh]);

    useEffect(() => {
        void refresh();
    }, [refresh, settings.pythonPath]);
    useEffect(() => {
        if (!busy) return;
        const timer = window.setInterval(refresh, 1500);
        return () => window.clearInterval(timer);
    }, [busy, refresh]);

    const install = async () => {
        if (busy || !status?.canUpdate) return;
        setUpdating(true);
        setResult(null);
        setProgress({ stage: 'checking' });
        try {
            const next = await window.electronAPI.updateWosai();
            if (mounted.current) setResult(next);
        } catch (error) {
            if (mounted.current)
                setResult({ success: false, code: 'INSTALL_FAILED', message: String(error) });
        } finally {
            if (mounted.current) {
                setUpdating(false);
                await refresh();
            }
        }
    };

    const openDirectory = async () => {
        try {
            const opened = await window.electronAPI.openWosaiDirectory();
            if (!opened.success) setResult({ success: false, code: 'PATH_INVALID', message: opened.message });
        } catch (error) {
            setResult({ success: false, code: 'PATH_INVALID', message: String(error) });
        }
    };

    const error = !busy && (result && !result.success ? result : status?.state === 'blocked' ? status : null);
    const phase = progress?.stage || 'checking';
    const version = result?.success ? result.version : status?.version;
    const commit = result?.success ? result.commit : status?.commit;

    return (
        <section aria-labelledby="wosai-heading" data-testid="wosai-settings" className="mt-8">
            <h2 id="wosai-heading" className="ui-section-title">
                {t('settings.wosai.title')}
            </h2>
            <div className="ui-panel">
                <div className="ui-row">
                    <div className="ui-row-label">
                        <div className="ui-row-title">WOSAI-ComfyUI</div>
                        <div className="ui-row-desc">{t('settings.wosai.description')}</div>
                    </div>
                    <div className="ui-row-control">
                        <span className="text-xs text-ink-soft">
                            {t('settings.wosai.version')}:{' '}
                            {version
                                ? `${version} · ${commit?.slice(0, 7) || ''}`
                                : status?.externalInstall
                                  ? t('settings.wosai.externalVersion', {
                                        version: status.externalVersion || '?'
                                    })
                                  : t('settings.wosai.notInstalled')}
                        </span>
                        <button
                            type="button"
                            onClick={() =>
                                window.electronAPI?.openUrl('https://github.com/xujianjian2004/WOSAI-ComfyUI')
                            }
                            disabled={!available}
                            className="ui-btn-secondary px-3 py-1.5 text-xs"
                        >
                            <ExternalLink size={13} />
                            {t('settings.wosai.project')}
                        </button>
                    </div>
                </div>
                <div className="ui-row">
                    <div className="ui-row-label">
                        <label htmlFor="wosai-path" className="ui-row-title">
                            {t('settings.wosai.directory')}
                        </label>
                        <div className="ui-row-desc">{t('settings.wosai.channel')}</div>
                    </div>
                    <div className="ui-row-control">
                        <input
                            id="wosai-path"
                            readOnly
                            value={status?.installPath || ''}
                            placeholder={t('settings.wosai.detecting')}
                            className="ui-field"
                        />
                        <button
                            type="button"
                            onClick={openDirectory}
                            disabled={!status?.installPath || busy}
                            title={t('settings.wosai.openDirectory')}
                            data-tip-placement="top"
                            aria-label={t('settings.wosai.openDirectory')}
                            className="ui-icon-btn"
                        >
                            <FolderOpen size={16} />
                        </button>
                    </div>
                </div>
                <div className="ui-row">
                    <div className="ui-row-label" />
                    <div className="ui-row-control">
                        <button
                            type="button"
                            onClick={install}
                            disabled={!available || !status?.canUpdate || busy}
                            className="ui-btn-primary px-4 py-2"
                        >
                            {busy ? (
                                <Loader2 size={15} className="animate-spin" />
                            ) : version ? (
                                <RefreshCw size={15} />
                            ) : (
                                <Download size={15} />
                            )}
                            {busy
                                ? t('settings.wosai.working')
                                : version
                                  ? t('settings.wosai.update')
                                  : t('settings.wosai.install')}
                        </button>
                        <button
                            type="button"
                            onClick={refresh}
                            disabled={!available || busy}
                            className="ui-btn-secondary px-3 py-2"
                        >
                            {t('settings.wosai.refresh')}
                        </button>
                    </div>
                </div>
                {(!busy && !error && status?.state === 'notInstalled') ||
                !available ||
                busy ||
                result?.success ||
                error ||
                result?.retainedPath ? (
                    <div className="px-5 py-4 border-t border-line/70 space-y-3">
                        {!busy && !error && status?.state === 'notInstalled' && (
                            <p
                                role="status"
                                className={`text-sm ${status.externalInstall ? 'text-statusWarning' : 'text-statusInfo'}`}
                            >
                                {status.externalInstall
                                    ? t('settings.wosai.adoptHint')
                                    : t('settings.wosai.installHint')}
                            </p>
                        )}
                        {!available && (
                            <p className="text-sm text-ink-muted">
                                {t('settings.messages.electronRequired')}
                            </p>
                        )}
                        {busy && (
                            <div role="status" className="space-y-2 text-statusInfo text-sm">
                                <p>
                                    {t(`settings.wosai.stages.${phase}`)}
                                    {phase === 'downloading' && progress?.percent !== undefined
                                        ? ` · ${progress.percent}%`
                                        : ''}
                                </p>
                                <progress
                                    aria-label={t('settings.wosai.working')}
                                    className="w-full h-1.5 accent-cyan-500"
                                    max={100}
                                    value={phase === 'downloading' ? progress?.percent : undefined}
                                />
                            </div>
                        )}
                        {!busy && !error && result?.success && (
                            <div role="status" className="text-sm text-statusSuccess">
                                <p>
                                    {t(
                                        result.code === 'UP_TO_DATE'
                                            ? 'settings.wosai.upToDate'
                                            : 'settings.wosai.success'
                                    )}
                                </p>
                                {result.restartRequired && (
                                    <p className="text-ink-soft">{t('settings.wosai.restart')}</p>
                                )}
                            </div>
                        )}
                        {error && (
                            <div
                                role="alert"
                                className="text-sm text-statusWarning space-y-2 animate-fade-up"
                            >
                                <p>
                                    {t(
                                        `settings.wosai.errors.${ERROR_CODES.has(error.code) ? error.code : 'INSTALL_FAILED'}`
                                    )}
                                </p>
                                {error.message && (
                                    <p className="text-xs whitespace-pre-wrap break-words select-text text-ink-muted max-w-full">
                                        {error.message}
                                    </p>
                                )}
                                <div className="flex gap-2 pt-1">
                                    <button
                                        type="button"
                                        onClick={install}
                                        disabled={busy}
                                        className="ui-btn-secondary px-3 py-1.5 text-xs"
                                    >
                                        {t('settings.wosai.retry')}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={onViewLogs}
                                        className="ui-btn-secondary px-3 py-1.5 text-xs"
                                    >
                                        {t('settings.wosai.viewLogs')}
                                    </button>
                                </div>
                            </div>
                        )}
                        {!busy && result?.retainedPath && (
                            <p className="text-xs text-ink-muted break-words select-text">
                                {t('settings.wosai.retained')}: {result.retainedPath}
                            </p>
                        )}
                    </div>
                ) : null}
            </div>
        </section>
    );
};

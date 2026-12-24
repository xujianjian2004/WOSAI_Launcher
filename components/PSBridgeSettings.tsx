import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, FolderOpen, Loader2, RefreshCw } from 'lucide-react';
import { AppSettings, PSBridgeProgress, PSBridgeResult, PSBridgeStatus } from '../types';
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

export const PSBridgeSettings: React.FC<{ settings: AppSettings; onViewLogs?: () => void }> = ({
    settings,
    onViewLogs
}) => {
    const { t } = useTranslation();
    const [status, setStatus] = useState<PSBridgeStatus | null>(null);
    const [result, setResult] = useState<PSBridgeResult | null>(null);
    const [progress, setProgress] = useState<PSBridgeProgress | null>(null);
    const [updating, setUpdating] = useState(false);
    const mounted = useRef(false);
    const requestId = useRef(0);
    const available = Boolean(window.electronAPI?.getPSBridgeStatus);
    const busy = updating || status?.state === 'busy';

    const refresh = useCallback(async () => {
        if (!window.electronAPI?.getPSBridgeStatus) return;
        const id = ++requestId.current;
        try {
            const next = await window.electronAPI.getPSBridgeStatus();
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
        const unsubscribe = window.electronAPI?.onPSBridgeProgress?.((next) => {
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
            const next = await window.electronAPI.updatePSBridge();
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
            const opened = await window.electronAPI.openPSBridgeDirectory();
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
        <section aria-labelledby="ps-bridge-heading" data-testid="ps-bridge-settings" className="mt-8">
            <h2 id="ps-bridge-heading" className="ui-section-title">
                {t('settings.bridge.title')}
            </h2>
            <div className="ui-panel">
                <div className="ui-row">
                    <div className="ui-row-label">
                        <div className="ui-row-title">WOSAI-ComfyUI</div>
                        <div className="ui-row-desc">{t('settings.bridge.description')}</div>
                    </div>
                    <div className="ui-row-control">
                        <span className="text-xs text-ink-soft">
                            {t('settings.bridge.version')}:{' '}
                            {version
                                ? `${version} · ${commit?.slice(0, 7) || ''}`
                                : status?.externalInstall
                                  ? t('settings.bridge.externalVersion', {
                                        version: status.externalVersion || '?'
                                    })
                                  : t('settings.bridge.notInstalled')}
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
                            {t('settings.bridge.project')}
                        </button>
                    </div>
                </div>
                <div className="ui-row">
                    <div className="ui-row-label">
                        <label htmlFor="ps-bridge-path" className="ui-row-title">
                            {t('settings.bridge.directory')}
                        </label>
                        <div className="ui-row-desc">{t('settings.bridge.channel')}</div>
                    </div>
                    <div className="ui-row-control">
                        <input
                            id="ps-bridge-path"
                            readOnly
                            value={status?.installPath || ''}
                            placeholder={t('settings.bridge.detecting')}
                            className="ui-field"
                        />
                        <button
                            type="button"
                            onClick={openDirectory}
                            disabled={!status?.installPath || busy}
                            title={t('settings.bridge.openDirectory')}
                            aria-label={t('settings.bridge.openDirectory')}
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
                                ? t('settings.bridge.working')
                                : version
                                  ? t('settings.bridge.update')
                                  : t('settings.bridge.install')}
                        </button>
                        <button
                            type="button"
                            onClick={refresh}
                            disabled={!available || busy}
                            className="ui-btn-secondary px-3 py-2"
                        >
                            {t('settings.bridge.refresh')}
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
                                    ? t('settings.bridge.adoptHint')
                                    : t('settings.bridge.installHint')}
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
                                    {t(`settings.bridge.stages.${phase}`)}
                                    {phase === 'downloading' && progress?.percent !== undefined
                                        ? ` · ${progress.percent}%`
                                        : ''}
                                </p>
                                <progress
                                    aria-label={t('settings.bridge.working')}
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
                                            ? 'settings.bridge.upToDate'
                                            : 'settings.bridge.success'
                                    )}
                                </p>
                                {result.restartRequired && (
                                    <p className="text-ink-soft">{t('settings.bridge.restart')}</p>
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
                                        `settings.bridge.errors.${ERROR_CODES.has(error.code) ? error.code : 'INSTALL_FAILED'}`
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
                                        {t('settings.bridge.retry')}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={onViewLogs}
                                        className="ui-btn-secondary px-3 py-1.5 text-xs"
                                    >
                                        {t('settings.bridge.viewLogs')}
                                    </button>
                                </div>
                            </div>
                        )}
                        {!busy && result?.retainedPath && (
                            <p className="text-xs text-ink-muted break-words select-text">
                                {t('settings.bridge.retained')}: {result.retainedPath}
                            </p>
                        )}
                    </div>
                ) : null}
            </div>
        </section>
    );
};

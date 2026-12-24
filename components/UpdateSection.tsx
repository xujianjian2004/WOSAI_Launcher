import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Download, Loader2, ArrowUpCircle, CheckCircle2, XCircle } from 'lucide-react';
import { UpdateCheckResult, UpdateProgressEvent } from '../types';
import { useTranslation } from '../i18n';
import { errorMessage } from '../services/errorText';

/**
 * Self-update affordance for the portable launcher. Check → (download+verify) →
 * apply on restart. Mirrors the release flow rather than a full app-store; when
 * offline or on an unconfigured release feed it degrades to a "check failed" line
 * without blocking the rest of the About page.
 */
export const UpdateSection: React.FC<{ version?: string }> = ({ version }) => {
    const { t } = useTranslation();
    const [state, setState] = useState<
        'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'latest' | 'error'
    >('idle');
    const [check, setCheck] = useState<UpdateCheckResult | null>(null);
    const [progress, setProgress] = useState<UpdateProgressEvent | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        return window.electronAPI?.onUpdateProgress?.((event) => setProgress(event)) || undefined;
    }, []);

    const runCheck = useCallback(async () => {
        if (!window.electronAPI?.updateCheck) return;
        setState('checking');
        setError('');
        try {
            const res = await window.electronAPI.updateCheck();
            setCheck(res);
            if (!res.ok) {
                setState('error');
                setError(res.message || t('update.failed'));
                return;
            }
            setState(res.hasUpdate ? 'available' : 'latest');
        } catch (e: unknown) {
            // An IPC-level rejection (not the handled {ok:false} path) would
            // otherwise leave the section stuck on "checking" with no retry.
            setState('error');
            setError(errorMessage(e) || t('update.failed'));
        }
    }, [t]);

    const runDownload = useCallback(async () => {
        setState('downloading');
        setProgress(null);
        setError('');
        try {
            const res = await window.electronAPI?.updateDownload?.();
            if (res?.ok) setState('ready');
            else {
                setState('error');
                setError(res?.message || t('update.downloadFailed'));
            }
        } catch (e: unknown) {
            setState('error');
            setError(errorMessage(e) || t('update.downloadFailed'));
        }
    }, [t]);

    const runInstall = useCallback(async () => {
        // The staged path is tracked in the main process; version is informational.
        try {
            const res = await window.electronAPI?.updateInstall?.({ version: check?.latest });
            if (res && res.ok === false) {
                setState('error');
                setError(res.message || t('update.failed'));
            }
        } catch (e: unknown) {
            setState('error');
            setError(errorMessage(e) || t('update.failed'));
        }
    }, [check, t]);

    const percent = progress?.percent ?? 0;
    const fmtMB = (n = 0) => (n / 1048576).toFixed(1);

    return (
        <div className="mt-4 shrink-0">
            <div className="ui-panel">
                <div className="flex items-center gap-3 px-5 py-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-blue-600/15 text-blue-400">
                        <ArrowUpCircle size={18} />
                    </span>
                    <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-ink">{t('update.title')}</div>
                        <div className="truncate text-xs text-ink-muted">
                            {state === 'idle' && t('update.idle')}
                            {state === 'checking' && t('update.checking')}
                            {state === 'latest' &&
                                t('update.latest', { version: version || check?.current || '' })}
                            {state === 'available' &&
                                t('update.available', {
                                    from: check?.current || '',
                                    to: check?.latest || ''
                                })}
                            {state === 'downloading' && t('update.downloading', { percent })}
                            {state === 'ready' && t('update.ready')}
                            {state === 'error' && (error || t('update.failed'))}
                        </div>
                    </div>
                    {(state === 'idle' || state === 'latest' || state === 'error') && (
                        <button onClick={runCheck} className="ui-btn-secondary px-3 py-1.5">
                            <RefreshCw size={13} />
                            {t('update.check')}
                        </button>
                    )}
                    {state === 'available' && (
                        <button onClick={runDownload} className="ui-btn-primary px-3 py-1.5">
                            <Download size={13} /> {t('update.download')}
                        </button>
                    )}
                    {state === 'downloading' && <Loader2 size={16} className="animate-spin text-blue-400" />}
                    {state === 'ready' && (
                        <button onClick={runInstall} className="ui-btn-primary px-3 py-1.5">
                            <CheckCircle2 size={13} /> {t('update.install')}
                        </button>
                    )}
                </div>

                {state === 'downloading' && (
                    <div className="px-5 pb-3">
                        <div className="h-1.5 overflow-hidden rounded-full bg-surface-hover/60">
                            <div
                                className="h-full bg-blue-500 transition-[width] duration-300"
                                style={{ width: `${percent}%` }}
                            />
                        </div>
                        {progress?.total ? (
                            <div className="mt-1 text-right text-[11px] tabular-nums text-ink-faint">
                                {fmtMB(progress.received)} / {fmtMB(progress.total)} MB
                            </div>
                        ) : null}
                    </div>
                )}

                {state === 'error' && (
                    <div className="flex items-center gap-2 border-t border-line px-5 py-2.5 text-xs text-statusWarning">
                        <XCircle size={14} /> {error}
                    </div>
                )}
            </div>
        </div>
    );
};

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Search, Upload } from 'lucide-react';
import { AppSettings, CustomNodeInfo, RegistryExtension } from '../types';
import { useTranslation } from '../i18n';
import { resolveError } from '../services/errorText';
import { errorMessage } from '../services/errorText';
import { safeHttpUrl } from '../services/safeUrl';
import { Notify, repoFolderName } from './ExtensionsShared';

// Installing survives navigation: the work happens in the main process, so the
// progress lives outside the component and a re-mounted page picks it up again.
const installStore: { value: { url: string; percent: number } | null; listeners: Set<() => void> } = {
    value: null,
    listeners: new Set()
};

const setInstallStore = (next: { url: string; percent: number } | null) => {
    installStore.value = next;
    installStore.listeners.forEach((listener) => listener());
};

export const ExtensionStore: React.FC<{
    settings: AppSettings;
    nodes: CustomNodeInfo[];
    onRefresh: () => void;
    onNotify: Notify;
    comfyRunning?: boolean;
    restartRequired?: boolean;
    onExtensionChanged?: () => void;
}> = ({ settings, nodes, onRefresh, onNotify, comfyRunning, restartRequired, onExtensionChanged }) => {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [items, setItems] = useState<RegistryExtension[]>([]);
    const [page, setPage] = useState(1);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<{ code: string; message?: string } | null>(null);
    const [manualUrl, setManualUrl] = useState('');
    // Installing runs straight from the button: it becomes a spinner that
    // reports the percentage coming from the main process, so there is no
    // modal to dismiss and no chance of an early confirm.
    const [, bumpInstall] = useState(0);
    const installJob = installStore.value;
    const [installFailure, setInstallFailure] = useState<{ url: string; text: string } | null>(null);
    // Guards the registry search/list: only the newest request may write state, so
    // a slow earlier response (a search racing a load-more) cannot clobber the
    // newer list or double-append a page.
    const loadSeqRef = useRef(0);

    useEffect(() => {
        // Demo mode (no preload bridge) has no install-progress IPC; skip so the
        // unguarded calls below cannot TypeError and blank the page.
        if (!window.electronAPI) return;
        const listener = () => bumpInstall((value) => value + 1);
        installStore.listeners.add(listener);
        const unsubscribe = window.electronAPI.onExtensionInstallProgress((progress) => {
            if (installStore.value && installStore.value.url === progress.url) {
                setInstallStore({ url: progress.url, percent: progress.percent });
            }
        });
        // Reattach to an install that started before this page was opened.
        window.electronAPI
            .getExtensionInstallStatus()
            .then((status) => {
                if (status && status.ok && status.progress) {
                    setInstallStore({ url: status.progress.url, percent: status.progress.percent });
                }
            })
            .catch(() => {});
        return () => {
            installStore.listeners.delete(listener);
            unsubscribe();
        };
    }, []);

    const installedFolders = useMemo(
        () => new Set(nodes.map((node) => node.dirName.toLowerCase().replace(/\.disabled$/, ''))),
        [nodes]
    );

    const load = useCallback(async (search: string, nextPage: number, append: boolean) => {
        if (!window.electronAPI?.searchExtensions) return;
        const seq = ++loadSeqRef.current;
        setLoading(true);
        setError(null);
        try {
            const result = await window.electronAPI.searchExtensions(search, nextPage);
            if (seq !== loadSeqRef.current) return; // a newer search superseded this one
            if (!result.ok) {
                setError({ code: result.code || 'FAILED', message: result.message });
                if (!append) setItems([]);
                return;
            }
            setItems((prev) => (append ? [...prev, ...result.items] : result.items));
            setTotal(result.total);
            setPage(nextPage);
        } catch (event: unknown) {
            if (seq !== loadSeqRef.current) return;
            setError({ code: 'FAILED', message: errorMessage(event) });
        } finally {
            if (seq === loadSeqRef.current) setLoading(false);
        }
    }, []);

    useEffect(() => {
        load('', 1, false);
    }, [load]);

    const submitSearch = (event: React.FormEvent) => {
        event.preventDefault();
        load(query, 1, false);
    };

    const isInstalled = (extension: RegistryExtension) =>
        installedFolders.has(repoFolderName(extension.repository)) ||
        installedFolders.has((extension.id || '').toLowerCase());

    const startInstall = async (url: string, name: string) => {
        if (!url || installJob) return;
        setInstallFailure(null);
        setInstallStore({ url, percent: 2 });
        try {
            const result = await window.electronAPI.installCustomNode(settings, url);
            if (!result.ok) {
                const message = resolveError(
                    'extensions.errors',
                    result.code || 'FAILED',
                    result.message || result.code || 'failed',
                    t
                );
                setInstallFailure({ url, text: message });
                onNotify(message, 'error');
                return;
            }
            setManualUrl('');
            onNotify(t('extensions.installedToast', { name: result.name || name }), 'success');
            onExtensionChanged?.();
            onRefresh();
        } catch (error: unknown) {
            const message = errorMessage(error);
            setInstallFailure({ url, text: message });
            onNotify(message, 'error');
        } finally {
            setInstallStore(null);
        }
    };

    return (
        <div className="h-full flex flex-col px-6 pt-4 pb-6 overflow-hidden">
            <form onSubmit={submitSearch} className="flex flex-wrap items-center gap-2 mb-3">
                <div className="relative">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
                    <input
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder={t('extensions.searchStore')}
                        className="ui-field pl-7 w-72"
                    />
                </div>
                <button type="submit" disabled={loading} className="ui-btn-secondary px-3 py-1.5">
                    {loading ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}{' '}
                    {t('extensions.search')}
                </button>
                {total > 0 && (
                    <span className="shrink-0 text-xs text-ink-muted">
                        {t('extensions.resultCount', { total })}
                    </span>
                )}

                {/* Manual install sits in the same row as the search: it is the
                    escape hatch for nodes that are not published to the registry. */}
                <input
                    value={manualUrl}
                    onChange={(event) => setManualUrl(event.target.value)}
                    placeholder={t('extensions.installUrlHint')}
                    aria-label={t('extensions.installUrlHint')}
                    className="ui-field min-w-0 flex-1 tabular-nums text-xs"
                    onKeyDown={(event) => {
                        if (event.key === 'Enter' && manualUrl.trim()) {
                            event.preventDefault();
                            startInstall(manualUrl.trim(), repoFolderName(manualUrl));
                        }
                    }}
                />
                <button
                    type="button"
                    onClick={() =>
                        manualUrl.trim() && startInstall(manualUrl.trim(), repoFolderName(manualUrl))
                    }
                    disabled={!manualUrl.trim() || !!installJob}
                    className="ui-btn-primary shrink-0 px-4 py-1.5 tabular-nums"
                >
                    {installJob && installJob.url === manualUrl.trim() ? (
                        <>
                            <Loader2 size={13} className="animate-spin" /> {installJob.percent}%
                        </>
                    ) : (
                        <>
                            <Upload size={13} /> {t('extensions.install')}
                        </>
                    )}
                </button>
                {comfyRunning && restartRequired && (
                    <span
                        className="shrink-0 text-statusWarning"
                        title={t('extensions.restartHint')}
                        aria-label={t('extensions.restartHint')}
                    >
                        <AlertTriangle size={14} />
                    </span>
                )}
            </form>

            <div className="flex-1 min-h-0 rounded-lg border border-line bg-surface-card overflow-hidden flex flex-col">
                <div
                    className="grid items-center gap-3 bg-surface-page/50 px-3 py-2.5 text-xs font-bold text-ink-muted border-b border-line"
                    style={{ gridTemplateColumns: 'minmax(180px, 1fr) minmax(0, 2fr) 96px' }}
                >
                    <div>{t('extensions.colName')}</div>
                    <div>{t('extensions.colSummary')}</div>
                    <div className="text-right pr-1">{t('extensions.colActions')}</div>
                </div>

                {error &&
                    (() => {
                        const text = resolveError(
                            'extensions.errors',
                            error.code,
                            error.message || error.code,
                            t
                        );
                        return (
                            <div className="flex flex-col items-center justify-center gap-3 py-16 text-ink-muted">
                                <AlertTriangle size={20} className="text-statusWarning" />
                                <p className="text-sm">{t('extensions.storeFailed')}</p>
                                <p className="text-xs text-ink-faint max-w-[520px] text-center break-words">
                                    {text}
                                </p>
                                <button
                                    onClick={() => load(query, 1, false)}
                                    className="ui-btn-secondary px-4 py-1.5"
                                >
                                    {t('versions.retry')}
                                </button>
                            </div>
                        );
                    })()}

                {!error && (
                    <div className="flex-1 overflow-y-auto scrollbar-default">
                        {items.map((extension) => {
                            const installed = isInstalled(extension);
                            return (
                                <div
                                    key={extension.id || extension.repository}
                                    className="grid items-center gap-3 px-3 py-2.5 border-b border-line/60 transition-colors duration-150 hover:bg-wash"
                                    style={{ gridTemplateColumns: 'minmax(180px, 1fr) minmax(0, 2fr) 96px' }}
                                >
                                    <div className="min-w-0">
                                        {safeHttpUrl(extension.repository) ? (
                                            <a
                                                href={safeHttpUrl(extension.repository)}
                                                target="_blank"
                                                rel="noreferrer"
                                                title={extension.name}
                                                className="flex items-center gap-1 text-sm text-ink-bright hover:text-brandInk hover:underline"
                                            >
                                                <span className="truncate">{extension.name}</span>
                                                <ExternalLink size={10} className="shrink-0 opacity-60" />
                                            </a>
                                        ) : (
                                            <span
                                                className="block truncate text-sm text-ink-bright"
                                                title={extension.name}
                                            >
                                                {extension.name}
                                            </span>
                                        )}
                                        <div className="text-[11px] text-ink-faint">
                                            {extension.version ? `v${extension.version}` : ''}
                                            {extension.downloads
                                                ? ` · ${extension.downloads.toLocaleString()}`
                                                : ''}
                                        </div>
                                    </div>
                                    <div
                                        className="text-xs text-ink-muted line-clamp-2"
                                        title={extension.description}
                                    >
                                        {extension.description || '—'}
                                    </div>
                                    <div className="flex justify-end">
                                        {installed ? (
                                            <span className="flex items-center gap-1 text-[11px] text-statusSuccess">
                                                <CheckCircle2 size={12} /> {t('extensions.installed')}
                                            </span>
                                        ) : installJob && installJob.url === extension.repository ? (
                                            <button
                                                disabled
                                                className="ui-btn-secondary px-3 py-1.5 text-xs tabular-nums"
                                            >
                                                <Loader2 size={12} className="animate-spin" />{' '}
                                                {installJob.percent}%
                                            </button>
                                        ) : (
                                            <button
                                                onClick={() =>
                                                    startInstall(extension.repository, extension.name)
                                                }
                                                disabled={!extension.repository || !!installJob}
                                                className="ui-btn-secondary px-3 py-1.5 text-xs"
                                                title={
                                                    installFailure &&
                                                    installFailure.url === extension.repository
                                                        ? installFailure.text
                                                        : undefined
                                                }
                                                data-tip-placement="top"
                                            >
                                                {t('extensions.install')}
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}

                        {loading && items.length === 0 && (
                            <div className="flex items-center justify-center gap-2 py-16 text-sm text-ink-muted">
                                <Loader2 size={15} className="animate-spin" /> {t('extensions.loading')}
                            </div>
                        )}
                        {!loading && items.length === 0 && (
                            <div className="flex items-center justify-center py-16 text-sm text-ink-faint">
                                {t('extensions.storeEmpty')}
                            </div>
                        )}
                        {!loading && items.length > 0 && items.length < total && (
                            <div className="flex justify-center py-3">
                                <button
                                    onClick={() => load(query, page + 1, true)}
                                    className="ui-btn-secondary px-4 py-1.5"
                                >
                                    {t('versions.loadMore')} ({items.length}/{total})
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {installFailure && (
                <p className="mt-2 flex items-start gap-1.5 text-xs text-statusDanger">
                    <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                    <span className="min-w-0 break-words">{installFailure.text}</span>
                </p>
            )}
        </div>
    );
};

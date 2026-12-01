import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Package, RefreshCw, Search, Globe, AlertTriangle, Loader2, Settings2 } from 'lucide-react';
import { AppSettings, EnvPackage } from '../types';
import { useTranslation } from '../i18n';
import { PYPI_MIRRORS, DEFAULT_MIRROR, mirrorLabel } from '../services/mirrorSources';

interface EnvironmentPageProps {
    settings: AppSettings;
    onSaveSettings: (settings: AppSettings) => void;
    onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
    onOpenSettings: () => void;
}

export const EnvironmentPage: React.FC<EnvironmentPageProps> = ({
    settings,
    onSaveSettings,
    onNotify,
    onOpenSettings
}) => {
    const { t } = useTranslation();
    const [packages, setPackages] = useState<EnvPackage[]>([]);
    const [pythonVersion, setPythonVersion] = useState('');
    const [pythonPath, setPythonPath] = useState('');
    const [layout, setLayout] = useState<string>('');
    const [loading, setLoading] = useState(false);
    const [failure, setFailure] = useState<{ code: string; message?: string } | null>(null);
    const [query, setQuery] = useState('');
    const [latency, setLatency] = useState<Record<string, number | null> | null>(null);
    const [testing, setTesting] = useState(false);
    const [mirror, setMirror] = useState(settings.pypiMirrorUrl || DEFAULT_MIRROR);

    const loadPackages = useCallback(async () => {
        if (!window.electronAPI?.getEnvPackages) return;
        setLoading(true);
        setFailure(null);
        try {
            const result = await window.electronAPI.getEnvPackages(settings);
            if (!result.ok) {
                setPackages([]);
                setFailure({ code: result.code || 'FAILED', message: result.message });
                return;
            }
            setPackages(result.packages);
            setPythonVersion(result.pythonVersion || '');
            setPythonPath(result.python || '');
        } catch (error: any) {
            setPackages([]);
            setFailure({ code: 'FAILED', message: String(error?.message || error) });
        } finally {
            setLoading(false);
        }
        // Only the interpreter matters here; switching the mirror must not rescan.
    }, [settings.comfyDir, settings.pythonPath]);

    useEffect(() => {
        loadPackages();
    }, [loadPackages]);

    // Layout label comes from the same resolver the launcher already uses.
    useEffect(() => {
        let cancelled = false;
        window.electronAPI?.getEnvironmentInfo?.(settings)
            .then(info => { if (!cancelled) setLayout(info.layout); })
            .catch(() => { /* the info card simply omits the row */ });
        return () => { cancelled = true; };
    }, [settings]);

    useEffect(() => {
        setMirror(settings.pypiMirrorUrl || DEFAULT_MIRROR);
    }, [settings.pypiMirrorUrl]);

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return packages;
        return packages.filter(pkg =>
            pkg.name.toLowerCase().includes(q) || pkg.version.toLowerCase().includes(q));
    }, [packages, query]);

    const runMirrorTest = async () => {
        if (!window.electronAPI?.testMirrors) return;
        setTesting(true);
        try {
            const result = await window.electronAPI.testMirrors(PYPI_MIRRORS.map(source => source.value));
            setLatency(result.latency || {});
            const reachable = Object.values(result.latency || {}).filter(ms => typeof ms === 'number').length;
            onNotify?.(t('environment.mirrorTested', { count: reachable }), reachable ? 'info' : 'error');
        } finally {
            setTesting(false);
        }
    };

    const applyMirror = () => {
        onSaveSettings({ ...settings, usePypiMirror: true, pypiMirrorUrl: mirror });
        onNotify?.(t('environment.mirrorApplied', { mirror: mirrorLabel(mirror) }), 'success');
    };

    const layoutLabel = (() => {
        if (!layout) return '';
        const key = `settings.layout${layout === 'desktop' ? 'Desktop' : layout === 'portable' ? 'Portable' : layout === 'huishi' ? 'Huishi' : 'Unknown'}`;
        return t(key);
    })();

    const errorText = (() => {
        if (!failure) return '';
        const key = `environment.errors.${failure.code}`;
        const text = t(key);
        return text === key ? (failure.message || failure.code) : text;
    })();

    return (
        <div className="h-full flex flex-col px-6 pt-4 pb-6 overflow-hidden">
            <div className="mb-3 flex items-center gap-3">
                <div className="relative">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-500" />
                    <input
                        value={query}
                        onChange={event => setQuery(event.target.value)}
                        placeholder={t('environment.search')}
                        className="ui-field w-64 pl-7"
                    />
                </div>
                <span className="text-xs text-gray-400">
                    {loading
                        ? t('environment.loading')
                        : t('environment.count', { count: filtered.length, total: packages.length })}
                </span>
                <div className="ml-auto flex items-center gap-2">
                    <button onClick={loadPackages} disabled={loading} className="ui-btn-secondary px-3 py-1.5">
                        <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> {t('environment.refresh')}
                    </button>
                </div>
            </div>

            <div className="flex min-h-0 flex-1 gap-4">
                {/* Package list */}
                <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-gray-700 bg-gray-800">
                    <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_160px] gap-3 border-b border-gray-700 bg-gray-900/50 px-4 py-2.5 text-xs font-bold text-gray-400">
                        <div>{t('environment.colName')}</div>
                        <div className="text-right">{t('environment.colVersion')}</div>
                    </div>

                    {loading && packages.length === 0 && (
                        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-gray-400">
                            <Loader2 size={15} className="animate-spin" /> {t('environment.loading')}
                        </div>
                    )}

                    {!loading && failure && (
                        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-gray-400">
                            <AlertTriangle size={20} className="text-statusWarning" />
                            <p className="max-w-[520px] text-center text-sm">{errorText}</p>
                            {failure.code === 'MISSING_PYTHON' ? (
                                <button onClick={onOpenSettings} className="ui-btn-secondary px-4 py-1.5">
                                    <Settings2 size={13} /> {t('environment.openSettings')}
                                </button>
                            ) : (
                                <button onClick={loadPackages} className="ui-btn-secondary px-4 py-1.5">
                                    {t('versions.retry')}
                                </button>
                            )}
                        </div>
                    )}

                    {!failure && !(loading && packages.length === 0) && filtered.length === 0 && (
                        <div className="flex flex-1 items-center justify-center text-sm text-gray-500">
                            {packages.length ? t('environment.noMatch') : t('environment.empty')}
                        </div>
                    )}

                    <div className="flex-1 overflow-y-auto scrollbar-default">
                        {filtered.map(pkg => (
                            <div
                                key={pkg.name}
                                className="grid grid-cols-[minmax(0,1fr)_160px] items-center gap-3 border-b border-gray-700/60 px-4 py-2 text-[13px] transition-colors duration-150 hover:bg-wash"
                            >
                                <div className="flex min-w-0 items-center gap-2">
                                    <Package size={13} className="shrink-0 text-gray-500" />
                                    <span className="truncate text-gray-200" title={pkg.name}>{pkg.name}</span>
                                    {pkg.editable && (
                                        <span className="shrink-0 rounded bg-gray-700/60 px-1 text-[10px] text-gray-400">
                                            {t('environment.editable')}
                                        </span>
                                    )}
                                </div>
                                <div className="truncate text-right font-mono text-xs text-gray-400" title={pkg.version}>
                                    {pkg.version || '—'}
                                </div>
                            </div>
                        ))}
                    </div>
                </section>

                {/* Side column */}
                <aside className="flex w-[340px] shrink-0 flex-col gap-3">
                    <div className="rounded-xl border border-gray-700 bg-gray-800 p-4">
                        <div className="mb-3 text-sm font-semibold text-gray-100">{t('environment.infoTitle')}</div>
                        <dl className="space-y-2 text-xs">
                            <div className="flex items-baseline gap-2">
                                <dt className="w-16 shrink-0 text-gray-400">{t('environment.python')}</dt>
                                <dd className="min-w-0 truncate font-mono text-gray-200" title={pythonVersion}>
                                    {pythonVersion || '—'}
                                </dd>
                            </div>
                            <div className="flex items-baseline gap-2">
                                <dt className="w-16 shrink-0 text-gray-400">{t('settings.layout')}</dt>
                                <dd className="min-w-0 truncate text-gray-200">{layoutLabel || '—'}</dd>
                            </div>
                            <div className="flex items-baseline gap-2">
                                <dt className="w-16 shrink-0 text-gray-400">{t('environment.packages')}</dt>
                                <dd className="min-w-0 text-gray-200">{packages.length}</dd>
                            </div>
                            <div className="flex items-start gap-2">
                                <dt className="w-16 shrink-0 text-gray-400">{t('environment.interpreter')}</dt>
                                <dd className="min-w-0 break-all font-mono text-[11px] leading-5 text-gray-400" title={pythonPath}>
                                    {pythonPath || '—'}
                                </dd>
                            </div>
                        </dl>
                    </div>

                    <div className="rounded-xl border border-gray-700 bg-gray-800 p-4">
                        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-gray-100">
                            <Globe size={14} className="text-brand" />
                            {t('environment.mirrorTitle')}
                        </div>

                        <div className="flex items-center gap-2">
                            <select
                                value={mirror}
                                onChange={event => setMirror(event.target.value)}
                                className="ui-field flex-1"
                                aria-label={t('environment.mirrorTitle')}
                            >
                                {PYPI_MIRRORS.map(source => (
                                    <option key={source.value} value={source.value}>{source.label}</option>
                                ))}
                            </select>
                            <button onClick={runMirrorTest} disabled={testing} className="ui-btn-secondary px-3 py-2">
                                {testing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                                {t('environment.test')}
                            </button>
                        </div>

                        <button
                            onClick={applyMirror}
                            disabled={mirror === settings.pypiMirrorUrl && settings.usePypiMirror}
                            className="ui-btn-primary mt-2 w-full px-3 py-2"
                        >
                            {mirror === settings.pypiMirrorUrl && settings.usePypiMirror
                                ? t('environment.mirrorActive')
                                : t('environment.apply')}
                        </button>

                        <div className="mt-3 space-y-1.5">
                            {latency ? PYPI_MIRRORS.map(source => {
                                const ms = latency[source.value];
                                const reachable = typeof ms === 'number';
                                return (
                                    <div key={source.value} className="flex items-center gap-2 text-[11px]">
                                        <span className={`h-1.5 w-1.5 rounded-full ${reachable ? (ms < 150 ? 'bg-statusSuccess' : 'bg-statusWarning') : 'bg-statusDanger'}`} />
                                        <span className="flex-1 truncate text-gray-400">{source.label}</span>
                                        <span className={`font-mono ${reachable ? 'text-gray-300' : 'text-statusDanger'}`}>
                                            {reachable ? `${ms} ms` : t('environment.timeout')}
                                        </span>
                                    </div>
                                );
                            }) : (
                                <p className="text-[11px] text-gray-500">{t('environment.testHint')}</p>
                            )}
                        </div>

                        {!settings.usePypiMirror && (
                            <p className="mt-3 flex items-start gap-1.5 text-[11px] text-statusWarning">
                                <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                                {t('environment.mirrorDisabled')}
                            </p>
                        )}

                        <p className="mt-3 text-[11px] leading-5 text-gray-500">{t('environment.mirrorNote')}</p>
                    </div>
                </aside>
            </div>
        </div>
    );
};

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Package, RefreshCw, Search, AlertTriangle, Loader2, Settings2,
    Download, Trash2, CheckCircle2, X, Copy, Ban
} from 'lucide-react';
import { AppSettings, EnvPackage, EnvTaskEvent } from '../types';
import { useTranslation } from '../i18n';
import { PYPI_MIRRORS, DEFAULT_MIRROR, mirrorLabel } from '../services/mirrorSources';
import { resolveError } from '../services/errorText';

interface EnvironmentPageProps {
    settings: AppSettings;
    onSaveSettings: (settings: AppSettings) => void;
    onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
    onOpenSettings: () => void;
    /** Embedded under the maintenance tabs: the strip already adds spacing. */
    compactTop?: boolean;
}

interface LogLine {
    id: number;
    text: string;
    tone: 'info' | 'ok' | 'error';
}

const MAX_LOG_LINES = 500;

function lineTone(text: string): LogLine['tone'] {
    if (/error|failed|traceback|could not|no matching distribution/i.test(text)) return 'error';
    if (/successfully installed|requirement already satisfied|no broken requirements/i.test(text)) return 'ok';
    return 'info';
}

export const EnvironmentPage: React.FC<EnvironmentPageProps> = ({
    settings,
    onSaveSettings,
    onNotify,
    onOpenSettings,
    compactTop = false
}) => {
    const { t } = useTranslation();
    const [packages, setPackages] = useState<EnvPackage[]>([]);
    const [pythonVersion, setPythonVersion] = useState('');
    const [pythonPath, setPythonPath] = useState('');
    const [layout, setLayout] = useState('');
    const [loading, setLoading] = useState(false);
    const [failure, setFailure] = useState<{ code: string; message?: string } | null>(null);
    const [query, setQuery] = useState('');

    const [latency, setLatency] = useState<Record<string, number | null> | null>(null);
    const [testing, setTesting] = useState(false);
    const [mirror, setMirror] = useState(settings.pypiMirrorUrl || DEFAULT_MIRROR);

    const [pkgName, setPkgName] = useState('');
    const [versions, setVersions] = useState<string[]>([]);
    const [selectedVersion, setSelectedVersion] = useState('');
    const [querying, setQuerying] = useState(false);

    const [logs, setLogs] = useState<LogLine[]>([]);
    const [task, setTask] = useState<{ id: string; label: string } | null>(null);
    const [uninstallTarget, setUninstallTarget] = useState<EnvPackage | null>(null);
    const logRef = useRef<HTMLDivElement>(null);
    const logSeq = useRef(0);

    const appendLog = useCallback((text: string, tone?: LogLine['tone']) => {
        const line = String(text || '').trim();
        if (!line) return;
        logSeq.current += 1;
        setLogs(previous => [...previous, { id: logSeq.current, text: line, tone: tone || lineTone(line) }].slice(-MAX_LOG_LINES));
    }, []);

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

    useEffect(() => {
        let cancelled = false;
        window.electronAPI?.getEnvironmentInfo?.(settings)
            .then(info => { if (!cancelled) setLayout(info.layout); })
            .catch(() => { /* the info row simply omits the value */ });
        return () => { cancelled = true; };
    }, [settings]);

    useEffect(() => {
        setMirror(settings.pypiMirrorUrl || DEFAULT_MIRROR);
    }, [settings.pypiMirrorUrl]);

    // Streaming output from the main process.
    useEffect(() => {
        if (!window.electronAPI?.onEnvTask) return;
        const off = window.electronAPI.onEnvTask((event: EnvTaskEvent) => {
            if (event.type === 'start') {
                setTask({ id: event.taskId, label: event.label || '' });
                appendLog(`> ${event.label || ''}`, 'info');
            } else if (event.type === 'log' && event.line) {
                appendLog(event.line);
            } else if (event.type === 'done') {
                setTask(null);
                if (event.ok) {
                    appendLog(t('environment.taskDone'), 'ok');
                    loadPackages();
                } else if (event.code === 'CONFLICTS') {
                    appendLog(t('environment.conflictsFound', { count: event.conflicts || 0 }), 'error');
                } else {
                    appendLog(resolveError('environment.errors', event.code, t('environment.taskFailed'), t), 'error');
                }
            }
        });
        return off;
    }, [appendLog, loadPackages, t]);

    useEffect(() => {
        if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
    }, [logs]);

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return packages;
        return packages.filter(pkg =>
            pkg.name.toLowerCase().includes(q) || pkg.version.toLowerCase().includes(q));
    }, [packages, query]);

    const installedVersion = useMemo(() => {
        const found = packages.find(pkg => pkg.name.toLowerCase() === pkgName.trim().toLowerCase());
        return found ? found.version : '';
    }, [packages, pkgName]);

    // Debounced version lookup once the user typed a package name.
    useEffect(() => {
        const name = pkgName.trim();
        if (!name) {
            setVersions([]);
            setSelectedVersion('');
            return;
        }
        let cancelled = false;
        const timer = window.setTimeout(async () => {
            setQuerying(true);
            try {
                const result = await window.electronAPI.getEnvVersions(settings, name);
                if (cancelled) return;
                setVersions(result.versions || []);
                const preferred = installedVersion && result.versions?.includes(installedVersion)
                    ? installedVersion
                    : (result.versions?.[0] || '');
                setSelectedVersion(preferred);
            } catch {
                if (!cancelled) setVersions([]);
            } finally {
                if (!cancelled) setQuerying(false);
            }
        }, 600);
        return () => { cancelled = true; window.clearTimeout(timer); };
    }, [pkgName, settings.comfyDir, settings.pythonPath]);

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

    const chooseMirror = (value: string) => {
        setMirror(value);
        if (value === settings.pypiMirrorUrl && settings.usePypiMirror) return;
        onSaveSettings({ ...settings, usePypiMirror: true, pypiMirrorUrl: value });
        onNotify?.(t('environment.mirrorApplied', { mirror: mirrorLabel(value) }), 'success');
    };

    const doInstall = async () => {
        const name = pkgName.trim();
        if (!name) return;
        const spec = selectedVersion ? `${name}==${selectedVersion}` : name;
        const upgrade = Boolean(installedVersion) && installedVersion !== selectedVersion;
        const result = await window.electronAPI.installEnvPackage(settings, { spec, upgrade });
        if (!result.ok && result.code !== 'BUSY') {
            onNotify?.(resolveError('environment.errors', result.code, result.message || result.code || 'failed', t), 'error');
        } else if (result.ok) {
            onNotify?.(t('environment.installedToast', { name: spec }), 'success');
        }
    };

    const doInstallWhl = async () => {
        const file = await window.electronAPI.selectFile([{ name: 'Wheel', extensions: ['whl'] }]);
        if (!file) return;
        const name = file.split(/[\\/]/).pop() || file;
        try {
            const result = await window.electronAPI.installEnvWheel(settings, { path: file });
            if (result.ok) {
                onNotify?.(t('environment.installedToast', { name }), 'success');
            } else if (result.code !== 'BUSY') {
                onNotify?.(resolveError('environment.errors', result.code, result.message || 'failed', t), 'error');
            }
        } catch (error) {
            // A rejected IPC used to vanish here, which made a broken handler
            // look like a button that does nothing.
            onNotify?.(String((error as Error)?.message || error), 'error');
        }
    };

    const doInstallSource = async () => {
        const dir = await window.electronAPI.selectDirectory();
        if (!dir) return;
        const name = dir.split(/[\\/]/).pop() || dir;
        try {
            const result = await window.electronAPI.installEnvSource(settings, { dir });
            if (result.ok) {
                onNotify?.(t('environment.installedToast', { name }), 'success');
            } else if (result.code !== 'BUSY') {
                onNotify?.(resolveError('environment.errors', result.code, result.message || 'failed', t), 'error');
            }
        } catch (error) {
            onNotify?.(String((error as Error)?.message || error), 'error');
        }
    };

    const doUninstall = async () => {
        if (!uninstallTarget) return;
        const target = uninstallTarget;
        setUninstallTarget(null);
        const result = await window.electronAPI.uninstallEnvPackage(settings, { name: target.name });
        if (result.ok) onNotify?.(t('environment.uninstalledToast', { name: target.name }), 'success');
    };

    const doCheck = async () => {
        const result = await window.electronAPI.checkEnvConflicts(settings);
        if (result.ok) {
            onNotify?.(t('environment.conflictsNone'), 'success');
        } else if (result.conflicts?.length) {
            onNotify?.(t('environment.conflictsFound', { count: result.conflicts.length }), 'error');
        }
    };

    const doExport = async () => {
        const result = await window.electronAPI.exportEnvRequirements(settings);
        if (result.ok) onNotify?.(t('environment.exported', { path: result.path || '' }), 'success');
    };

    const doImport = async () => {
        const result = await window.electronAPI.importEnvRequirements(settings);
        if (result.ok) onNotify?.(t('environment.importDone'), 'success');
    };

    const layoutLabel = (() => {
        if (!layout) return '';
        const key = `settings.layout${layout === 'desktop' ? 'Desktop' : layout === 'portable' ? 'Portable' : layout === 'huishi' ? 'Huishi' : 'Unknown'}`;
        return t(key);
    })();

    const errorText = (() => {
        if (!failure) return '';
        return resolveError('environment.errors', failure.code, failure.message || failure.code, t);
    })();

    const busy = Boolean(task);
    const activeMirror = mirror === settings.pypiMirrorUrl && Boolean(settings.usePypiMirror);

    return (
        <div className={`h-full flex flex-col px-6 pb-6 overflow-hidden ${compactTop ? 'pt-2' : 'pt-4'}`}>
            <div className="mb-2 flex items-center gap-3">
                <div className="relative">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
                    <input
                        value={query}
                        onChange={event => setQuery(event.target.value)}
                        placeholder={t('environment.search')}
                        className="ui-field w-60 pl-7"
                    />
                </div>
                <span className="text-xs text-ink-muted">
                    {loading
                        ? t('environment.loading')
                        : t('environment.count', { count: filtered.length, total: packages.length })}
                </span>
                <div className="ml-auto flex items-center gap-2">
                    <button onClick={loadPackages} disabled={loading || busy} className="ui-btn-secondary px-3 py-1.5">
                        <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> {t('environment.refresh')}
                    </button>
                </div>
            </div>

            <div className="mb-3 flex items-center gap-2 text-[11px] text-ink-faint">
                <span className="tabular-nums text-ink-muted">{pythonVersion || '—'}</span>
                {layoutLabel && <><span className="text-ink-fainter">·</span><span>{layoutLabel}</span></>}
                <span className="text-ink-fainter">·</span>
                <span>{packages.length} {t('environment.packages')}</span>
                <span className="text-ink-fainter">·</span>
                <span className="truncate tabular-nums" title={pythonPath}>{pythonPath || '—'}</span>
            </div>

            <div className="flex min-h-0 flex-1 gap-4">
                <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface-card">
                    <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_150px_40px] gap-3 border-b border-line bg-surface-page/50 px-4 py-2.5 text-xs font-bold text-ink-muted">
                        <div>{t('environment.colName')}</div>
                        <div className="text-right">{t('environment.colVersion')}</div>
                        <div />
                    </div>

                    {loading && packages.length === 0 && (
                        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-ink-muted">
                            <Loader2 size={15} className="animate-spin" /> {t('environment.loading')}
                        </div>
                    )}

                    {!loading && failure && (
                        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-ink-muted">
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
                        <div className="flex flex-1 items-center justify-center text-sm text-ink-faint">
                            {packages.length ? t('environment.noMatch') : t('environment.empty')}
                        </div>
                    )}

                    <div className="flex-1 overflow-y-auto scrollbar-default">
                        {filtered.map(pkg => (
                            <div
                                key={pkg.name}
                                className="group grid grid-cols-[minmax(0,1fr)_150px_40px] items-center gap-3 border-b border-line/60 px-4 py-2 text-[13px] transition-colors duration-150 hover:bg-wash"
                            >
                                <div className="flex min-w-0 items-center gap-2">
                                    <Package size={13} className="shrink-0 text-ink-faint" />
                                    <span className="truncate text-ink" title={pkg.name}>{pkg.name}</span>
                                    {pkg.editable && (
                                        <span className="shrink-0 rounded bg-surface-hover/60 px-1 text-[10px] text-ink-muted">
                                            {t('environment.editable')}
                                        </span>
                                    )}
                                </div>
                                <div className="truncate text-right tabular-nums text-xs text-ink-muted" title={pkg.version}>
                                    {pkg.version || '—'}
                                </div>
                                <div className="flex justify-end">
                                    <button
                                        onClick={() => setUninstallTarget(pkg)}
                                        disabled={busy}
                                        className="rounded p-1 text-ink-fainter opacity-0 transition-opacity duration-150 hover:text-statusDanger group-hover:opacity-100 focus-visible:opacity-100"
                                        title={t('environment.uninstall')}
                                        aria-label={`${t('environment.uninstall')} ${pkg.name}`}
                                    >
                                        <Trash2 size={13} />
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                </section>

                <aside className="w-[340px] shrink-0 flex flex-col min-h-0 overflow-hidden">
                    <div className="flex flex-1 flex-col rounded-xl border border-line bg-surface-card">
                    <div className="px-4 py-1.5">
                        <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-ink-bright">
                            {t('environment.installTitle')}
                            {installedVersion && (
                                <span className="ml-auto text-[11px] font-normal tabular-nums text-ink-faint" title={t('environment.installedHint', { version: installedVersion })}>
                                    {installedVersion}
                                </span>
                            )}
                        </div>
                        <div className="flex items-center gap-2">
                            <input
                                value={pkgName}
                                onChange={event => setPkgName(event.target.value)}
                                placeholder={t('environment.namePlaceholder')}
                                className="ui-field h-9 min-w-0 flex-1 tabular-nums text-xs"
                                aria-label={t('environment.namePlaceholder')}
                            />
                            <button
                                onClick={doInstall}
                                disabled={!pkgName.trim() || busy}
                                className="ui-btn-primary h-9 shrink-0 px-3"
                                title={t('environment.installHint')}
                            >
                                <Download size={13} />
                                {installedVersion ? t('environment.upgrade') : t('environment.install')}
                            </button>
                        </div>
                        <div className="mt-1 flex items-center gap-2">
                            <select
                                value={selectedVersion}
                                onChange={event => setSelectedVersion(event.target.value)}
                                className="ui-field h-9 min-w-0 flex-1 tabular-nums text-xs"
                                aria-label={t('environment.version')}
                            >
                                {querying && <option value="">{t('environment.querying')}</option>}
                                {!querying && versions.length === 0 && <option value="">—</option>}
                                {versions.map(version => (
                                    <option key={version} value={version}>{version}</option>
                                ))}
                            </select>
                            <button onClick={doInstallWhl} disabled={busy} className="ui-btn-secondary h-9 shrink-0 px-2 text-[11px]">
                                {t('environment.installWhl')}
                            </button>
                            <button onClick={doInstallSource} disabled={busy} className="ui-btn-secondary h-9 shrink-0 px-2 text-[11px]">
                                {t('environment.installSource')}
                            </button>
                        </div>
                    </div>

                    <div className="border-t border-line/70 px-4 py-1.5">
                        <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-ink-bright">
                            {t('environment.toolsTitle')}
                        </div>
                        <div className="grid grid-cols-4 gap-2">
                            <button onClick={doCheck} disabled={busy} className="ui-btn-secondary h-8 px-1 text-[11px]">
                                {t('environment.checkConflicts')}
                            </button>
                            <button onClick={doExport} disabled={busy} className="ui-btn-secondary h-8 px-1 text-[11px]">
                                {t('environment.exportList')}
                            </button>
                            <button onClick={doImport} disabled={busy} className="ui-btn-secondary h-8 px-1 text-[11px]">
                                {t('environment.importList')}
                            </button>
                            <button
                                onClick={() => window.electronAPI.openDirectory('ComfyUI')}
                                className="ui-btn-secondary h-8 px-1 text-[11px]"
                            >
                                {t('environment.openDir')}
                            </button>
                        </div>
                    </div>

                    <div className="flex-1 border-t border-line/70 px-4 py-1.5 flex flex-col">
                        <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-ink-bright">
                            {t('environment.mirrorTitle')}
                            {activeMirror && (
                                <span className="ml-auto flex items-center gap-1 text-[11px] font-normal text-ink-muted">
                                    <CheckCircle2 size={12} className="text-statusSuccess" />
                                    {t('environment.mirrorOn')}
                                </span>
                            )}
                        </div>
                        {/* Picking a source applies it: the extra "选用" step only
                            added a row that did not fit at short window heights. */}
                        <div className="flex items-center gap-2">
                            <select
                                value={mirror}
                                onChange={event => chooseMirror(event.target.value)}
                                className="ui-field h-9 min-w-0 flex-1"
                                aria-label={t('environment.mirrorTitle')}
                            >
                                {PYPI_MIRRORS.map(source => (
                                    <option key={source.value} value={source.value}>{source.label}</option>
                                ))}
                            </select>
                            <button onClick={runMirrorTest} disabled={testing} className="ui-btn-secondary h-9 shrink-0 px-3">
                                {testing ? t('environment.testing') : t('environment.test')}
                            </button>
                        </div>

                        <div className="mt-1.5 flex-1 min-h-0">
                            {latency ? (
                                <div className="grid h-full grid-cols-2 auto-rows-fr gap-2">
                                    {PYPI_MIRRORS.map(source => {
                                        const ms = latency[source.value];
                                        const reachable = typeof ms === 'number';
                                        const current = source.value === settings.pypiMirrorUrl && Boolean(settings.usePypiMirror);
                                        return (
                                            <div
                                                key={source.value}
                                                className={`flex min-w-0 items-center gap-1.5 rounded-md border px-2 py-2 text-[11px] ${current ? 'border-brand/60 bg-brand/10' : 'border-line/70 bg-surface-card/50'}`}
                                            >
                                                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${reachable ? (ms < 150 ? 'bg-statusSuccess' : 'bg-statusWarning') : 'bg-statusDanger'}`} />
                                                <span className={`min-w-0 flex-1 truncate ${current ? 'text-ink' : 'text-ink-muted'}`} title={source.label}>{source.label}</span>
                                                <span className={`shrink-0 tabular-nums ${reachable ? 'text-ink-soft' : 'text-statusDanger'}`}>
                                                    {reachable ? `${ms} ms` : t('environment.timeout')}
                                                </span>
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <p className="text-[11px] text-ink-faint">{t('environment.testHint')}</p>
                            )}
                        </div>

                        {!settings.usePypiMirror && (
                            <p className="mt-1 flex items-start gap-1.5 text-[11px] text-statusWarning">
                                <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                                {t('environment.mirrorDisabled')}
                            </p>
                        )}
                    </div>
                    </div>
                </aside>
            </div>

            {/* Task log */}
            <div className="mt-3 shrink-0 rounded-xl border border-line bg-surface-card">
                <div className="flex items-center gap-2 border-b border-line/70 px-4 py-2">
                    <span className="text-xs font-semibold text-ink">{t('environment.taskLog')}</span>
                    <span className="flex items-center gap-1.5 text-[11px] text-ink-faint">
                        {task ? (
                            <><Loader2 size={11} className="animate-spin" /> {task.label}</>
                        ) : t('environment.taskIdle')}
                    </span>
                    <div className="ml-auto flex items-center gap-1.5">
                        {task && (
                            <button onClick={() => window.electronAPI.cancelEnvTask()} className="ui-btn-ghost px-2 py-1 text-[11px] text-statusDanger">
                                <Ban size={12} /> {t('environment.cancel')}
                            </button>
                        )}
                        <button
                            onClick={() => navigator.clipboard.writeText(logs.map(line => line.text).join('\n'))}
                            disabled={!logs.length}
                            className="ui-btn-ghost px-2 py-1 text-[11px]"
                        >
                            <Copy size={12} /> {t('environment.copy')}
                        </button>
                        <button onClick={() => setLogs([])} disabled={!logs.length} className="ui-btn-ghost px-2 py-1 text-[11px]">
                            <X size={12} /> {t('environment.clearLog')}
                        </button>
                    </div>
                </div>
                <div ref={logRef} className="task-log overflow-y-auto scrollbar-default px-4 py-2 font-mono text-[11px] leading-5">
                    {logs.length === 0 ? (
                        <div className="text-ink-faint">{t('environment.logEmpty')}</div>
                    ) : logs.map(line => (
                        <div
                            key={line.id}
                            className={`break-all ${line.tone === 'error' ? 'text-statusDanger' : line.tone === 'ok' ? 'text-statusSuccess' : 'text-ink-muted'}`}
                        >
                            {line.text}
                        </div>
                    ))}
                </div>
            </div>

            {uninstallTarget && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-label={t('environment.uninstallTitle')}
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-backdrop-in"
                    onClick={() => setUninstallTarget(null)}
                >
                    <div
                        className="w-[440px] rounded-xl border border-line bg-surface-card shadow-2xl animate-modal-in"
                        onClick={event => event.stopPropagation()}
                    >
                        <div className="flex items-center justify-between border-b border-line px-5 py-3">
                            <div className="flex items-center gap-2 font-semibold text-ink-bright">
                                <Trash2 size={16} className="text-statusDanger" />
                                {t('environment.uninstallTitle')}
                            </div>
                            <button onClick={() => setUninstallTarget(null)} className="text-ink-faint hover:text-ink-soft" aria-label={t('common.cancel')}>
                                <X size={16} />
                            </button>
                        </div>
                        <div className="space-y-2 px-5 py-4 text-sm">
                            <p className="text-ink-soft">{t('environment.uninstallDesc', { name: uninstallTarget.name })}</p>
                            <p className="text-xs text-ink-faint">{t('environment.uninstallWarn')}</p>
                        </div>
                        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
                            <button onClick={() => setUninstallTarget(null)} className="ui-btn-secondary px-4 py-1.5">{t('common.cancel')}</button>
                            <button onClick={doUninstall} className="ui-btn-danger px-4 py-1.5" autoFocus>{t('environment.confirmUninstall')}</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

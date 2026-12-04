import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    AlertTriangle, CheckCircle2, ExternalLink, FolderOpen, Loader2,
    RefreshCw, Search, Trash2, Upload, X, ArrowUpCircle, ShieldCheck, PackagePlus
} from 'lucide-react';
import { AppSettings, CustomNodeInfo, DependencyReport, ExtensionAction, RegistryExtension } from '../types';
import { useTranslation } from '../i18n';
import { resolveError } from '../services/errorText';

type Notify = (text: string, tone?: 'info' | 'error' | 'success') => void;

// One column definition shared by the header and every row, so the two can
// never drift apart (a plain <table> with fixed widths does drift).
// The installed-extension table lets the user drag its column borders, so each
// width is stored in px. The last column stays flexible so the table always
// fills the panel instead of leaving a gap on the right.
const COLUMN_WIDTHS_KEY = 'extensions.columnWidths';
const COLUMN_DEFAULTS = [54, 200, 220, 90, 90, 145, 165];
const COLUMN_MIN = [44, 160, 80, 50, 50, 110, 120];
const COLUMN_MAX = 640;
const COLUMN_LABELS = [
    'extensions.colEnabled',
    'extensions.colName',
    'extensions.colRemote',
    'extensions.colBranch',
    'extensions.colVersion',
    'extensions.colDate',
    'extensions.colActions'
];

function readColumnWidths(): number[] {
    try {
        const saved = JSON.parse(localStorage.getItem(COLUMN_WIDTHS_KEY) || '[]');
        if (Array.isArray(saved) && saved.length === COLUMN_DEFAULTS.length) {
            return saved.map((value, index) => (typeof value === 'number' && Number.isFinite(value)
                ? Math.min(COLUMN_MAX, Math.max(COLUMN_MIN[index], value))
                : COLUMN_DEFAULTS[index]));
        }
    } catch (_error) {
        // A corrupt or unavailable store simply falls back to the defaults.
    }
    return COLUMN_DEFAULTS.slice();
}

function repoFolderName(url: string): string {
    const base = (url || '').split(/[\\/]/).pop() || '';
    return base.replace(/\.git$/i, '').toLowerCase();
}

/** Modal shell shared by every extension dialog. */
const Dialog: React.FC<{
    title: string;
    icon: React.ReactNode;
    onClose: () => void;
    children: React.ReactNode;
    footer: React.ReactNode;
}> = ({ title, icon, onClose, children, footer }) => (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 animate-backdrop-in" onClick={onClose}>
        <div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className="w-[480px] rounded-lg border border-gray-700 bg-gray-800 shadow-xl animate-modal-in"
            onClick={event => event.stopPropagation()}
        >
            <div className="flex items-center justify-between px-5 py-3 border-b border-gray-700">
                <div className="flex items-center gap-2 text-gray-100 font-semibold">
                    {icon}
                    {title}
                </div>
                <button onClick={onClose} className="text-gray-500 hover:text-gray-300 transition-colors" aria-label="close">
                    <X size={16} />
                </button>
            </div>
            <div className="px-5 py-4 space-y-2 text-sm">{children}</div>
            <div className="flex justify-end gap-2 px-5 py-3 border-t border-gray-700">{footer}</div>
        </div>
    </div>
);

export const InstalledExtensions: React.FC<{
    settings: AppSettings;
    nodes: CustomNodeInfo[];
    loading: boolean;
    error: { code: string; message?: string } | null;
    onRefresh: () => void;
    onNotify: Notify;
    comfyRunning?: boolean;
}> = ({ settings, nodes, loading, error, onRefresh, onNotify, comfyRunning }) => {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [busy, setBusy] = useState('');
    const [failure, setFailure] = useState<string | null>(null);
    const [updates, setUpdates] = useState<Record<string, 'behind' | 'current' | 'unknown'>>({});
    const [checking, setChecking] = useState(false);
    const [bulkOpen, setBulkOpen] = useState(false);
    const [depsOpen, setDepsOpen] = useState(false);
    const [depsLoading, setDepsLoading] = useState(false);
    const [depsInstalling, setDepsInstalling] = useState(false);
    const [depsReport, setDepsReport] = useState<DependencyReport | null>(null);
    const [uninstallTarget, setUninstallTarget] = useState<CustomNodeInfo | null>(null);
    const [versionTarget, setVersionTarget] = useState<CustomNodeInfo | null>(null);
    const [tags, setTags] = useState<string[]>([]);
    const [tagsLoading, setTagsLoading] = useState(false);
    const [selectedRef, setSelectedRef] = useState('');

    // Column widths are user-controlled: drag a header border to rebalance the
    // table when a column is mostly whitespace.
    const [colWidths, setColWidths] = useState<number[]>(readColumnWidths);
    const dragRef = useRef<{ target: number; sign: number; startX: number; startWidth: number } | null>(null);
    // The name column absorbs the leftover width, so the table always fills the
    // panel; every other column keeps the exact px width the user dragged to.
    const gridColumns = useMemo(() => colWidths
        .map((width, index) => (index === 1 ? `minmax(${width}px, 1fr)` : `${width}px`))
        .join(' '), [colWidths]);

    useEffect(() => {
        try {
            localStorage.setItem(COLUMN_WIDTHS_KEY, JSON.stringify(colWidths));
        } catch (_error) {
            // Storage may be unavailable; the widths then only live for this run.
        }
    }, [colWidths]);

    const startColumnDrag = (index: number, event: React.MouseEvent) => {
        event.preventDefault();
        // The name column is flexible, so dragging its right border resizes the
        // next column in the opposite direction: the border still tracks the
        // pointer one-to-one.
        const target = index === 1 ? 2 : index;
        dragRef.current = {
            target,
            sign: index === 1 ? -1 : 1,
            startX: event.clientX,
            startWidth: colWidths[target]
        };
        document.body.style.cursor = 'col-resize';
    };

    useEffect(() => {
        const onMove = (event: MouseEvent) => {
            const drag = dragRef.current;
            if (!drag) return;
            const width = Math.min(
                COLUMN_MAX,
                Math.max(COLUMN_MIN[drag.target], drag.startWidth + drag.sign * (event.clientX - drag.startX))
            );
            setColWidths(prev => (prev[drag.target] === width
                ? prev
                : prev.map((value, index) => (index === drag.target ? width : value))));
        };
        const onUp = () => {
            if (!dragRef.current) return;
            dragRef.current = null;
            document.body.style.cursor = '';
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        return () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            document.body.style.cursor = '';
        };
    }, []);

    const describe = useCallback((result: ExtensionAction) => {
        const code = result.code || 'FAILED';
        return resolveError('extensions.errors', code, result.message || code, t);
    }, [t]);

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return nodes;
        return nodes.filter(node =>
            node.name.toLowerCase().includes(q) || node.remote.toLowerCase().includes(q));
    }, [nodes, query]);

    const enabledCount = nodes.filter(node => node.enabled).length;

    // Which git nodes are behind their remote. Resolved in one background pass
    // (the main process caches it), so the column can label every row.
    const checkUpdates = useCallback(async (list: CustomNodeInfo[]) => {
        if (!window.electronAPI?.checkCustomNodeUpdates) return;
        const items = list.filter(node => node.isGit)
            .map(node => ({ dirName: node.dirName, hash: node.hash, branch: node.branch, isGit: node.isGit }));
        if (!items.length) return;
        setChecking(true);
        try {
            const result = await window.electronAPI.checkCustomNodeUpdates(settings, items);
            if (!result.ok) return;
            const next: Record<string, 'behind' | 'current' | 'unknown'> = {};
            for (const [dirName, value] of Object.entries(result.updates)) next[dirName] = value.status;
            setUpdates(next);
        } finally {
            setChecking(false);
        }
    }, [settings]);

    useEffect(() => {
        checkUpdates(nodes);
    }, [nodes, checkUpdates]);

    const behindNodes = useMemo(
        () => nodes.filter(node => updates[node.dirName] === 'behind'),
        [nodes, updates]
    );

    // Nodes with a pending update float to the top, newest publish date first,
    // so the rows that need action are always the first thing on screen. The
    // rest keep the alphabetical order the main process sends.
    const ordered = useMemo(() => {
        const behind = filtered.filter(node => updates[node.dirName] === 'behind');
        if (!behind.length) return filtered;
        const rest = filtered.filter(node => updates[node.dirName] !== 'behind');
        behind.sort((a, b) =>
            (b.date || '').localeCompare(a.date || '') ||
            a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
        return [...behind, ...rest];
    }, [filtered, updates]);

    const pinnedCount = useMemo(
        () => filtered.filter(node => updates[node.dirName] === 'behind').length,
        [filtered, updates]
    );

    const handleToggle = async (node: CustomNodeInfo, enabled: boolean) => {
        setBusy(`toggle:${node.dirName}`);
        setFailure(null);
        try {
            const result = await window.electronAPI.setCustomNodeEnabled(settings, node.dirName, enabled);
            if (!result.ok) {
                setFailure(describe(result));
                return;
            }
            onNotify(t(enabled ? 'extensions.enabledToast' : 'extensions.disabledToast', { name: node.name }), 'success');
            onRefresh();
        } finally {
            setBusy('');
        }
    };

    const handleUpdate = async (node: CustomNodeInfo) => {
        setBusy(`update:${node.dirName}`);
        setFailure(null);
        try {
            const result = await window.electronAPI.updateCustomNode(settings, node.dirName);
            if (!result.ok) {
                setFailure(`${node.name}: ${describe(result)}`);
                onNotify(describe(result), 'error');
                return;
            }
            onNotify(
                t(result.changed ? 'extensions.updatedToast' : 'extensions.upToDateToast', { name: node.name }),
                'success'
            );
            onRefresh();
        } finally {
            setBusy('');
        }
    };

    const openDepsReport = async () => {
        if (!window.electronAPI?.getDepsReport) return;
        setDepsLoading(true);
        try {
            const report = await window.electronAPI.getDepsReport(settings);
            setDepsReport(report);
            setDepsOpen(true);
        } finally {
            setDepsLoading(false);
        }
    };

    const installMissingDeps = async () => {
        const specs = depsReport?.uniqueSpecs || [];
        if (!specs.length) return;
        setDepsInstalling(true);
        try {
            const result = await window.electronAPI.installEnvSpecs(settings, { specs });
            if (result.ok) {
                onNotify(t('extensions.depsInstalled', { count: specs.length }), 'success');
                const report = await window.electronAPI.getDepsReport(settings);
                setDepsReport(report);
            } else {
                onNotify(describe(result), 'error');
            }
        } finally {
            setDepsInstalling(false);
        }
    };

    const handleUpdateAll = async () => {
        setBulkOpen(false);
        const targets = behindNodes.map(node => node.dirName);
        if (!targets.length) return;
        setBusy('bulk');
        setFailure(null);
        try {
            const result = await window.electronAPI.updateAllCustomNodes(settings, targets);
            if (!result.ok) {
                setFailure(describe(result));
                return;
            }
            const updated = result.updated?.length || 0;
            onNotify(t('extensions.bulkDone', { count: updated }), 'success');
            if (result.failed && result.failed.length) {
                setFailure(t('extensions.bulkFailed', { count: result.failed.length }));
            }
            onRefresh();
        } finally {
            setBusy('');
        }
    };

    const handleUninstall = async () => {
        if (!uninstallTarget) return;
        const node = uninstallTarget;
        setBusy(`remove:${node.dirName}`);
        try {
            const result = await window.electronAPI.uninstallCustomNode(settings, node.dirName);
            setUninstallTarget(null);
            if (!result.ok) {
                setFailure(describe(result));
                return;
            }
            onNotify(t('extensions.uninstalledToast', { name: node.name }), 'success');
            onRefresh();
        } finally {
            setBusy('');
        }
    };

    const openVersions = async (node: CustomNodeInfo) => {
        setVersionTarget(node);
        setTags([]);
        setSelectedRef('');
        setTagsLoading(true);
        try {
            const result = await window.electronAPI.getCustomNodeRefs(settings, node.dirName);
            setTags(result.ok ? result.tags : []);
        } finally {
            setTagsLoading(false);
        }
    };

    const handleCheckout = async () => {
        if (!versionTarget || !selectedRef) return;
        setBusy(`checkout:${versionTarget.dirName}`);
        try {
            const result = await window.electronAPI.checkoutCustomNode(settings, versionTarget.dirName, selectedRef);
            setVersionTarget(null);
            if (!result.ok) {
                setFailure(describe(result));
                return;
            }
            onNotify(t('extensions.checkedOutToast', { name: versionTarget.name, ref: selectedRef }), 'success');
            onRefresh();
        } finally {
            setBusy('');
        }
    };

    return (
        <div className="h-full flex flex-col px-6 pt-4 pb-6 overflow-hidden">
            <div className="flex items-center gap-2 mb-3">
                <div className="relative">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-500" />
                    <input
                        value={query}
                        onChange={event => setQuery(event.target.value)}
                        placeholder={t('extensions.searchInstalled')}
                        className="ui-field pl-7 w-64"
                    />
                </div>
                <span className="text-xs text-gray-400">
                    {t('extensions.installedCount', { enabled: enabledCount, total: nodes.length })}
                </span>
                {checking && (
                    <span className="flex items-center gap-1 text-xs text-gray-500">
                        <Loader2 size={11} className="animate-spin" /> {t('extensions.checking')}
                    </span>
                )}
                <div className="ml-auto flex items-center gap-2">
                    {comfyRunning && (
                        <span className="flex items-center gap-1 text-xs text-statusWarning">
                            <AlertTriangle size={12} /> {t('extensions.restartHint')}
                        </span>
                    )}
                    <button onClick={() => window.electronAPI.openDirectory('ComfyUI/custom_nodes')} className="ui-btn-secondary px-3 py-1.5">
                        <FolderOpen size={13} /> {t('extensions.openDir')}
                    </button>
                    <button
                        onClick={openDepsReport}
                        disabled={Boolean(busy) || depsLoading}
                        className="ui-btn-secondary px-3 py-1.5"
                        title={t('extensions.depsTip')}
                    >
                        {depsLoading ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
                        {t('extensions.depsCheck')}
                    </button>
                    <button onClick={onRefresh} disabled={loading} className="ui-btn-secondary px-3 py-1.5">
                        <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> {t('extensions.refresh')}
                    </button>
                    <button
                        onClick={() => setBulkOpen(true)}
                        disabled={Boolean(busy) || loading || !behindNodes.length}
                        className="ui-btn-primary px-3 py-1.5"
                        title={behindNodes.length
                            ? t('extensions.updateAllTip', { count: behindNodes.length })
                            : t('extensions.noUpdates')}
                    >
                        <ArrowUpCircle size={13} />
                        {t('extensions.updateAll')}
                        {behindNodes.length > 0 && (
                            <span className="ml-0.5 rounded bg-black/20 px-1 text-[10px] leading-4">{behindNodes.length}</span>
                        )}
                    </button>
                </div>
            </div>

            {failure && (
                <div className="mb-3 flex items-start gap-2 rounded-md border border-statusDangerBorder bg-statusDangerSoft px-3 py-2 text-xs text-statusDanger animate-fade-in">
                    <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                    <span className="min-w-0 break-words">{failure}</span>
                    <button onClick={() => setFailure(null)} className="ml-auto text-gray-400 hover:text-gray-200" aria-label="dismiss">
                        <X size={13} />
                    </button>
                </div>
            )}

            <div className="flex-1 min-h-0 rounded-lg border border-gray-700 bg-gray-800 overflow-hidden flex flex-col">
                <div className="flex-1 overflow-auto scrollbar-default">
                    <div
                        className="sticky top-0 z-20 grid items-center gap-3 bg-gray-900 px-3 py-2.5 text-[13px] font-bold text-gray-400 border-b border-gray-700"
                        style={{ gridTemplateColumns: gridColumns }}
                    >
                        {COLUMN_LABELS.map((label, index) => (
                            <div
                                key={label}
                                className={`relative min-w-0 ${index === 0 ? 'pl-1' : ''} ${index === COLUMN_LABELS.length - 1 ? 'text-right pr-1' : ''}`}
                            >
                                <span className="block truncate">{t(label)}</span>
                                {index < COLUMN_LABELS.length - 1 && (
                                    <span
                                        role="separator"
                                        aria-orientation="vertical"
                                        aria-label={t('extensions.resizeColumn')}
                                        onMouseDown={event => startColumnDrag(index, event)}
                                        onDoubleClick={() => setColWidths(prev => prev.map((width, i) => {
                                        const target = index === 1 ? 2 : index;
                                        return i === target ? COLUMN_DEFAULTS[target] : width;
                                    }))}
                                        className="absolute -right-[7px] top-0 z-10 h-full w-[7px] cursor-col-resize transition-colors duration-120 hover:bg-brand/60"
                                    />
                                )}
                            </div>
                        ))}
                    </div>

                    {loading && nodes.length === 0 && (
                        <div className="flex items-center justify-center gap-2 py-16 text-sm text-gray-400">
                            <Loader2 size={15} className="animate-spin" /> {t('extensions.loading')}
                        </div>
                    )}

                    {!loading && error && (() => {
                        const text = resolveError('extensions.errors', error.code, error.message || error.code, t);
                        return (
                            <div className="flex flex-col items-center justify-center gap-3 py-16 text-gray-400">
                                <AlertTriangle size={20} className="text-statusWarning" />
                                <p className="text-sm">{t('extensions.listFailed')}</p>
                                <p className="text-xs text-gray-500 max-w-[520px] text-center break-words">
                                    {text}
                                </p>
                                <button onClick={onRefresh} className="ui-btn-secondary px-4 py-1.5">{t('versions.retry')}</button>
                            </div>
                        );
                    })()}

                    {!error && !(loading && nodes.length === 0) && filtered.length === 0 && (
                        <div className="flex items-center justify-center py-16 text-sm text-gray-500">
                            {nodes.length ? t('extensions.noMatch') : t('extensions.emptyInstalled')}
                        </div>
                    )}

                    {pinnedCount > 0 && (
                            <div className="flex items-center gap-1.5 border-b border-gray-700/60 bg-statusWarningSoft px-3 py-1.5 text-[11px] font-semibold text-statusWarning">
                                <ArrowUpCircle size={11} />
                                {t('extensions.groupUpdates', { count: pinnedCount })}
                            </div>
                        )}
                        {ordered.map((node, index) => {
                            const toggling = busy === `toggle:${node.dirName}`;
                            const updating = busy === `update:${node.dirName}`;
                            const removing = busy === `remove:${node.dirName}`;
                            return (
                                <React.Fragment key={node.dirName}>
                                <div
                                    className={`grid items-center gap-3 px-3 py-2 border-b border-gray-700/60 text-sm transition-colors duration-150 hover:bg-wash ${node.enabled ? '' : 'opacity-60'}`}
                                    style={{ gridTemplateColumns: gridColumns }}
                                >
                                    <div className="pl-1">
                                        <button
                                            role="switch"
                                            aria-checked={node.enabled}
                                            aria-label={node.name}
                                            disabled={Boolean(busy)}
                                            onClick={() => handleToggle(node, !node.enabled)}
                                            className={`ui-toggle ${toggling ? 'opacity-50' : ''}`}
                                        />
                                    </div>
                                    <div className="min-w-0">
                                        <div className="truncate text-gray-100" title={node.message || node.name}>{node.name}</div>
                                    </div>
                                    <div className="min-w-0 text-xs">
                                        {node.remote ? (
                                            <a
                                                href={node.remote}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="flex items-center gap-1 text-brandInk hover:underline"
                                                title={node.remote}
                                            >
                                                <span className="truncate">{node.remote.replace(/^https?:\/\//, '').replace(/^github\.com\//, '')}</span>
                                                <ExternalLink size={10} className="shrink-0" />
                                            </a>
                                        ) : (
                                            <span className="text-gray-500">{t('extensions.localInstall')}</span>
                                        )}
                                    </div>
                                    <div className="tabular-nums text-[13px] text-gray-400 truncate">{node.branch || '—'}</div>
                                    <div className="tabular-nums text-[13px] text-gray-400 truncate" title={node.hash}>
                                        {node.hash || '—'}
                                    </div>
                                    <div className="tabular-nums text-[13px] text-gray-400 truncate">{node.date || '—'}</div>
                                    <div className="flex items-center justify-end gap-1">
                                        {node.isGit ? (
                                            <>
                                                {updates[node.dirName] === 'current' ? (
                                                    <span className="px-2 py-1 text-[13px] text-gray-500">{t('extensions.latest')}</span>
                                                ) : (
                                                    <button
                                                        onClick={() => handleUpdate(node)}
                                                        disabled={Boolean(busy)}
                                                        className={`ui-btn-ghost px-2 py-1 text-[13px] ${updates[node.dirName] === 'behind' ? 'font-medium text-statusDanger hover:text-statusDanger' : ''}`}
                                                        title={updates[node.dirName] === 'behind' ? t('extensions.hasUpdate') : undefined}
                                                    >
                                                        {updating ? <Loader2 size={12} className="animate-spin" /> : null}
                                                        {t('extensions.update')}
                                                    </button>
                                                )}
                                                <button
                                                    onClick={() => openVersions(node)}
                                                    disabled={Boolean(busy)}
                                                    className="ui-btn-ghost px-2 py-1 text-[13px]"
                                                >
                                                    {t('extensions.switchVersion')}
                                                </button>
                                            </>
                                        ) : (
                                            <span className="px-2 text-[13px] text-gray-500">{t('extensions.localOnly')}</span>
                                        )}
                                        <button
                                            onClick={() => setUninstallTarget(node)}
                                            disabled={Boolean(busy)}
                                            className="ui-btn-ghost px-2 py-1 text-[11px] text-gray-400 hover:text-statusDanger"
                                            title={t('extensions.uninstall')}
                                        >
                                            {removing ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                                        </button>
                                    </div>
                                </div>
                                {index === pinnedCount - 1 && pinnedCount < ordered.length && (
                                    <div className="h-[2px] bg-gray-700" />
                                )}
                                </React.Fragment>
                            );
                        })}
                </div>
            </div>

            {depsOpen && depsReport && (
                <Dialog
                    title={t('extensions.depsTitle')}
                    icon={<ShieldCheck size={16} className="text-brandInk" />}
                    onClose={() => !depsInstalling && setDepsOpen(false)}
                    footer={
                        <>
                            <button onClick={() => setDepsOpen(false)} disabled={depsInstalling} className="ui-btn-secondary px-4 py-1.5">
                                {t('common.cancel')}
                            </button>
                            <button
                                onClick={installMissingDeps}
                                disabled={depsInstalling || !(depsReport.uniqueSpecs || []).length}
                                className="ui-btn-primary px-4 py-1.5"
                                autoFocus
                            >
                                {depsInstalling ? <Loader2 size={13} className="animate-spin" /> : <PackagePlus size={13} />}
                                {t('extensions.depsInstall', { count: (depsReport.uniqueSpecs || []).length })}
                            </button>
                        </>
                    }
                >
                    {!depsReport.ok ? (
                        <p className="text-sm text-statusDanger">{t('extensions.depsFailed')}</p>
                    ) : depsReport.nodes.length === 0 ? (
                        <p className="text-sm text-gray-300">{t('extensions.depsClean', { checked: depsReport.checked || 0 })}</p>
                    ) : (
                        <p className="text-sm text-gray-300">
                            {t('extensions.depsSummary', {
                                nodes: depsReport.nodes.length,
                                count: (depsReport.uniqueSpecs || []).length
                            })}
                        </p>
                    )}
                    {depsReport.ok && depsReport.nodes.length > 0 && (
                        <div className="max-h-64 divide-y divide-gray-700/70 overflow-y-auto scrollbar-default rounded-md border border-gray-700">
                            {depsReport.nodes.slice(0, 40).map(node => (
                                <div key={node.dirName} className="px-3 py-2">
                                    <div className="flex items-center gap-2 text-xs text-gray-200">
                                        <span className="truncate">{node.name}</span>
                                        <span className="shrink-0 text-[11px] text-gray-500">
                                            {t('extensions.depsMissingCount', { count: node.missing.length })}
                                        </span>
                                    </div>
                                    <div className="mt-1 flex flex-wrap gap-1">
                                        {node.missing.slice(0, 8).map(item => (
                                            <span key={item.name} className="rounded bg-gray-900/60 px-1.5 py-0.5 tabular-nums text-[10px] text-gray-400">
                                                {item.spec || item.name}
                                            </span>
                                        ))}
                                        {node.missing.length > 8 && (
                                            <span className="text-[10px] text-gray-500">+{node.missing.length - 8}</span>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                    {depsInstalling && (
                        <p className="flex items-center gap-2 text-[11px] text-gray-400">
                            <Loader2 size={12} className="animate-spin" /> {t('extensions.depsInstalling')}
                        </p>
                    )}
                </Dialog>
            )}

            {bulkOpen && (
                <Dialog
                    title={t('extensions.bulkTitle')}
                    icon={<ArrowUpCircle size={16} className="text-brandInk" />}
                    onClose={() => setBulkOpen(false)}
                    footer={
                        <>
                            <button onClick={() => setBulkOpen(false)} className="ui-btn-secondary px-4 py-1.5">
                                {t('common.cancel')}
                            </button>
                            <button onClick={handleUpdateAll} className="ui-btn-primary px-4 py-1.5" autoFocus>
                                {t('extensions.confirmBulk')}
                            </button>
                        </>
                    }
                >
                    <p className="text-gray-300">{t('extensions.bulkDesc', { count: behindNodes.length })}</p>
                    <p className="text-xs text-gray-500">{t('extensions.bulkSkip')}</p>
                </Dialog>
            )}

            {uninstallTarget && (
                <Dialog
                    title={t('extensions.uninstallTitle')}
                    icon={<Trash2 size={16} className="text-statusDanger" />}
                    onClose={() => setUninstallTarget(null)}
                    footer={
                        <>
                            <button onClick={() => setUninstallTarget(null)} className="ui-btn-secondary px-4 py-1.5">
                                {t('common.cancel')}
                            </button>
                            <button onClick={handleUninstall} className="ui-btn-danger px-4 py-1.5" autoFocus>
                                {t('extensions.confirmUninstall')}
                            </button>
                        </>
                    }
                >
                    <p className="text-gray-300">{t('extensions.uninstallDesc', { name: uninstallTarget.name })}</p>
                    <p className="text-xs text-gray-500">{t('extensions.uninstallRestore')}</p>
                </Dialog>
            )}

            {versionTarget && (
                <Dialog
                    title={t('extensions.versionTitle', { name: versionTarget.name })}
                    icon={<RefreshCw size={16} className="text-brandInk" />}
                    onClose={() => setVersionTarget(null)}
                    footer={
                        <>
                            <button onClick={() => setVersionTarget(null)} className="ui-btn-secondary px-4 py-1.5">
                                {t('common.cancel')}
                            </button>
                            <button onClick={handleCheckout} disabled={!selectedRef} className="ui-btn-primary px-4 py-1.5">
                                {t('extensions.confirmSwitch')}
                            </button>
                        </>
                    }
                >
                    {tagsLoading ? (
                        <div className="flex items-center gap-2 text-sm text-gray-400 py-6 justify-center">
                            <Loader2 size={14} className="animate-spin" /> {t('extensions.loading')}
                        </div>
                    ) : tags.length === 0 ? (
                        <p className="text-sm text-gray-400 py-4 text-center">{t('extensions.noTags')}</p>
                    ) : (
                        <div className="max-h-64 overflow-y-auto scrollbar-default rounded-md border border-gray-700 divide-y divide-gray-700/70">
                            {tags.map(tag => (
                                <button
                                    key={tag}
                                    onClick={() => setSelectedRef(tag)}
                                    className={`w-full flex items-center gap-2 px-3 py-2 text-left text-xs tabular-nums transition-colors duration-120 ${selectedRef === tag ? 'bg-brandSoft text-gray-100' : 'text-gray-300 hover:bg-wash'}`}
                                >
                                    <span className={`w-3 h-3 rounded-full border ${selectedRef === tag ? 'border-brand bg-brand' : 'border-gray-600'}`} />
                                    {tag}
                                </button>
                            ))}
                        </div>
                    )}
                    <p className="text-xs text-gray-500">{t('extensions.checkoutHint')}</p>
                </Dialog>
            )}
        </div>
    );
};

// Installing survives navigation: the work happens in the main process, so the
// progress lives outside the component and a re-mounted page picks it up again.
const installStore: { value: { url: string; percent: number } | null; listeners: Set<() => void> } = {
    value: null,
    listeners: new Set()
};

const setInstallStore = (next: { url: string; percent: number } | null) => {
    installStore.value = next;
    installStore.listeners.forEach(listener => listener());
};

export const ExtensionStore: React.FC<{
    settings: AppSettings;
    nodes: CustomNodeInfo[];
    onRefresh: () => void;
    onNotify: Notify;
    comfyRunning?: boolean;
}> = ({ settings, nodes, onRefresh, onNotify, comfyRunning }) => {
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

    useEffect(() => {
        const listener = () => bumpInstall(value => value + 1);
        installStore.listeners.add(listener);
        const unsubscribe = window.electronAPI.onExtensionInstallProgress(progress => {
            if (installStore.value && installStore.value.url === progress.url) {
                setInstallStore({ url: progress.url, percent: progress.percent });
            }
        });
        // Reattach to an install that started before this page was opened.
        window.electronAPI
            .getExtensionInstallStatus()
            .then(status => {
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
        () => new Set(nodes.map(node => node.dirName.toLowerCase().replace(/\.disabled$/, ''))),
        [nodes]
    );

    const load = useCallback(async (search: string, nextPage: number, append: boolean) => {
        setLoading(true);
        setError(null);
        try {
            const result = await window.electronAPI.searchExtensions(search, nextPage);
            if (!result.ok) {
                setError({ code: result.code || 'FAILED', message: result.message });
                if (!append) setItems([]);
                return;
            }
            setItems(prev => (append ? [...prev, ...result.items] : result.items));
            setTotal(result.total);
            setPage(nextPage);
        } catch (event: any) {
            setError({ code: 'FAILED', message: String(event?.message || event) });
        } finally {
            setLoading(false);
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
                const message = resolveError('extensions.errors', result.code || 'FAILED', result.message || result.code || 'failed', t);
                setInstallFailure({ url, text: message });
                onNotify(message, 'error');
                return;
            }
            setManualUrl('');
            onNotify(t('extensions.installedToast', { name: result.name || name }), 'success');
            onRefresh();
        } catch (error: any) {
            const message = String(error?.message || error);
            setInstallFailure({ url, text: message });
            onNotify(message, 'error');
        } finally {
            setInstallStore(null);
        }
    };

    return (
        <div className="h-full flex flex-col px-6 pt-4 pb-6 overflow-hidden">
            <form onSubmit={submitSearch} className="flex items-center gap-2 mb-3">
                <div className="relative">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-500" />
                    <input
                        value={query}
                        onChange={event => setQuery(event.target.value)}
                        placeholder={t('extensions.searchStore')}
                        className="ui-field pl-7 w-72"
                    />
                </div>
                <button type="submit" disabled={loading} className="ui-btn-secondary px-3 py-1.5">
                    {loading ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />} {t('extensions.search')}
                </button>
                {total > 0 && (
                    <span className="shrink-0 text-xs text-gray-400">{t('extensions.resultCount', { total })}</span>
                )}

                {/* Manual install sits in the same row as the search: it is the
                    escape hatch for nodes that are not published to the registry. */}
                <input
                    value={manualUrl}
                    onChange={event => setManualUrl(event.target.value)}
                    placeholder={t('extensions.installUrlHint')}
                    aria-label={t('extensions.installUrlHint')}
                    className="ui-field min-w-0 flex-1 tabular-nums text-xs"
                    onKeyDown={event => {
                        if (event.key === 'Enter' && manualUrl.trim()) {
                            event.preventDefault();
                            startInstall(manualUrl.trim(), repoFolderName(manualUrl));
                        }
                    }}
                />
                <button
                    type="button"
                    onClick={() => manualUrl.trim() && startInstall(manualUrl.trim(), repoFolderName(manualUrl))}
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
                {comfyRunning && (
                    <span className="shrink-0 text-statusWarning" title={t('extensions.restartHint')} aria-label={t('extensions.restartHint')}>
                        <AlertTriangle size={14} />
                    </span>
                )}
            </form>

            <div className="flex-1 min-h-0 rounded-lg border border-gray-700 bg-gray-800 overflow-hidden flex flex-col">
                <div
                    className="grid items-center gap-3 bg-gray-900/50 px-3 py-2.5 text-xs font-bold text-gray-400 border-b border-gray-700"
                    style={{ gridTemplateColumns: 'minmax(180px, 1fr) minmax(0, 2fr) 96px' }}
                >
                    <div>{t('extensions.colName')}</div>
                    <div>{t('extensions.colSummary')}</div>
                    <div className="text-right pr-1">{t('extensions.colActions')}</div>
                </div>

                {error && (() => {
                    const text = resolveError('extensions.errors', error.code, error.message || error.code, t);
                    return (
                        <div className="flex flex-col items-center justify-center gap-3 py-16 text-gray-400">
                            <AlertTriangle size={20} className="text-statusWarning" />
                            <p className="text-sm">{t('extensions.storeFailed')}</p>
                            <p className="text-xs text-gray-500 max-w-[520px] text-center break-words">
                                {text}
                            </p>
                            <button onClick={() => load(query, 1, false)} className="ui-btn-secondary px-4 py-1.5">
                                {t('versions.retry')}
                            </button>
                        </div>
                    );
                })()}

                {!error && (
                    <div className="flex-1 overflow-y-auto scrollbar-default">
                        {items.map(extension => {
                            const installed = isInstalled(extension);
                            return (
                                <div
                                    key={extension.id || extension.repository}
                                    className="grid items-center gap-3 px-3 py-2.5 border-b border-gray-700/60 transition-colors duration-150 hover:bg-wash"
                                    style={{ gridTemplateColumns: 'minmax(180px, 1fr) minmax(0, 2fr) 96px' }}
                                >
                                    <div className="min-w-0">
                                        {extension.repository ? (
                                            <a
                                                href={extension.repository}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="flex items-center gap-1 text-sm text-gray-100 hover:text-brandInk hover:underline"
                                            >
                                                <span className="truncate">{extension.name}</span>
                                                <ExternalLink size={10} className="shrink-0 opacity-60" />
                                            </a>
                                        ) : (
                                            <span className="text-sm text-gray-100 truncate">{extension.name}</span>
                                        )}
                                        <div className="text-[11px] text-gray-500">
                                            {extension.version ? `v${extension.version}` : ''}
                                            {extension.downloads ? ` · ${extension.downloads.toLocaleString()}` : ''}
                                        </div>
                                    </div>
                                    <div className="text-xs text-gray-400 line-clamp-2" title={extension.description}>
                                        {extension.description || '—'}
                                    </div>
                                    <div className="flex justify-end">
                                        {installed ? (
                                            <span className="flex items-center gap-1 text-[11px] text-statusSuccess">
                                                <CheckCircle2 size={12} /> {t('extensions.installed')}
                                            </span>
                                        ) : installJob && installJob.url === extension.repository ? (
                                            <button disabled className="ui-btn-secondary px-3 py-1 text-[11px] tabular-nums">
                                                <Loader2 size={12} className="animate-spin" /> {installJob.percent}%
                                            </button>
                                        ) : (
                                            <button
                                                onClick={() => startInstall(extension.repository, extension.name)}
                                                disabled={!extension.repository || !!installJob}
                                                className="ui-btn-secondary px-3 py-1 text-[11px]"
                                                title={installFailure && installFailure.url === extension.repository ? installFailure.text : undefined}
                                            >
                                                {t('extensions.install')}
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}

                        {loading && items.length === 0 && (
                            <div className="flex items-center justify-center gap-2 py-16 text-sm text-gray-400">
                                <Loader2 size={15} className="animate-spin" /> {t('extensions.loading')}
                            </div>
                        )}
                        {!loading && items.length === 0 && (
                            <div className="flex items-center justify-center py-16 text-sm text-gray-500">
                                {t('extensions.storeEmpty')}
                            </div>
                        )}
                        {!loading && items.length > 0 && items.length < total && (
                            <div className="flex justify-center py-3">
                                <button onClick={() => load(query, page + 1, true)} className="ui-btn-secondary px-4 py-1.5">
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

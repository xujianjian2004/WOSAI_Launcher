import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    AlertTriangle,
    FolderOpen,
    Loader2,
    RefreshCw,
    Search,
    X,
    ArrowUpCircle,
    ShieldCheck
} from 'lucide-react';
import { AppSettings, CustomNodeInfo, DependencyReport, ExtensionAction } from '../types';
import { useTranslation } from '../i18n';
import { resolveError } from '../services/errorText';
import { RepoMeta, loadRepoMeta, parseRepoSlug, readMirror } from '../services/repoMetaService';
import {
    Notify,
    COLUMN_WIDTHS_KEY,
    COLUMN_DEFAULTS,
    COLUMN_MIN,
    COLUMN_MAX,
    COLUMN_LABELS,
    readColumnWidths
} from './ExtensionsShared';
import { ExtensionDialogs } from './ExtensionDialogs';
import { ExtensionRow } from './ExtensionRow';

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
    const [updates, setUpdates] = useState<Record<string, 'behind' | 'current' | 'unknown' | 'unreachable'>>(
        {}
    );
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
    // Monotonic id for the tags fetch so a slow response for node A cannot land
    // after node B's dialog opened and leave A's tag list applied to B on checkout.
    const versionReqRef = useRef(0);

    // Column widths are user-controlled: drag a header border to rebalance the
    // table when a column is mostly whitespace.
    const [colWidths, setColWidths] = useState<number[]>(readColumnWidths);
    // P1-6 GitHub metadata mirror: cache paints instantly, refresh streams in.
    const [repoMeta, setRepoMeta] = useState<Record<string, RepoMeta>>(readMirror);
    const dragRef = useRef<{ target: number; sign: number; startX: number; startWidth: number } | null>(null);
    // The name column absorbs the leftover width, so the table always fills the
    // panel; every other column keeps the exact px width the user dragged to.
    const gridColumns = useMemo(
        () =>
            colWidths
                .map((width, index) => (index === 1 ? `minmax(${width}px, 1fr)` : `${width}px`))
                .join(' '),
        [colWidths]
    );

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
            setColWidths((prev) =>
                prev[drag.target] === width
                    ? prev
                    : prev.map((value, index) => (index === drag.target ? width : value))
            );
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

    const describe = useCallback(
        (result: ExtensionAction) => {
            const code = result.code || 'FAILED';
            return resolveError('extensions.errors', code, result.message || code, t);
        },
        [t]
    );

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return nodes;
        return nodes.filter(
            (node) => node.name.toLowerCase().includes(q) || node.remote.toLowerCase().includes(q)
        );
    }, [nodes, query]);

    const enabledCount = nodes.filter((node) => node.enabled).length;

    // Which git nodes are behind their remote. Resolved in one background pass
    // (the main process caches it), so the column can label every row.
    const checkUpdates = useCallback(
        async (list: CustomNodeInfo[]) => {
            if (!window.electronAPI?.checkCustomNodeUpdates) return;
            const items = list
                .filter((node) => node.isGit)
                .map((node) => ({
                    dirName: node.dirName,
                    hash: node.hash,
                    branch: node.branch,
                    isGit: node.isGit,
                    remote: node.remote
                }));
            if (!items.length) return;
            setChecking(true);
            try {
                const result = await window.electronAPI.checkCustomNodeUpdates(settings, items);
                if (!result.ok) return;
                const next: Record<string, 'behind' | 'current' | 'unknown' | 'unreachable'> = {};
                for (const [dirName, value] of Object.entries(result.updates)) next[dirName] = value.status;
                setUpdates(next);
            } finally {
                setChecking(false);
            }
        },
        [settings]
    );

    useEffect(() => {
        checkUpdates(nodes);
    }, [nodes, checkUpdates]);

    // Metadata mirror refresh (P1-6): slugs of the GitHub remotes currently on
    // screen. The localStorage cache renders instantly; the background refresh
    // streams updated entries in one repo at a time.
    useEffect(() => {
        const slugs = nodes.map((node) => parseRepoSlug(node.remote)).filter(Boolean);
        setRepoMeta(readMirror());
        if (slugs.length) {
            void loadRepoMeta(slugs, settings, (slug, meta) =>
                setRepoMeta((prev) => ({ ...prev, [slug]: meta }))
            );
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [nodes]);

    const behindNodes = useMemo(
        () => nodes.filter((node) => updates[node.dirName] === 'behind'),
        [nodes, updates]
    );

    // Nodes with a pending update float to the top, newest publish date first,
    // so the rows that need action are always the first thing on screen. The
    // rest are ordered by update date descending as well — freshly updated
    // plugins land right below the pinned group instead of vanishing into
    // alphabetical order. Same date falls back to the plugin name.
    // The date is the GitHub mirror's pushed_at when known (ST-Launcher style),
    // falling back to the local HEAD date for non-GitHub / offline rows.
    const upstreamDate = useCallback(
        (node: CustomNodeInfo) => {
            const meta = repoMeta[parseRepoSlug(node.remote)];
            return meta && !meta.notFound ? meta.pushedAt.slice(0, 10) : '';
        },
        [repoMeta]
    );
    const effDate = useCallback(
        (node: CustomNodeInfo) => upstreamDate(node) || node.date || '',
        [upstreamDate]
    );
    const byNewestFirst = useCallback(
        (a: CustomNodeInfo, b: CustomNodeInfo) =>
            effDate(b).localeCompare(effDate(a)) ||
            a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
        [effDate]
    );
    const ordered = useMemo(() => {
        const behind = filtered.filter((node) => updates[node.dirName] === 'behind');
        const rest = filtered.filter((node) => updates[node.dirName] !== 'behind').sort(byNewestFirst);
        if (!behind.length) return rest;
        return [...behind.sort(byNewestFirst), ...rest];
    }, [filtered, updates, byNewestFirst]);

    const pinnedCount = useMemo(
        () => filtered.filter((node) => updates[node.dirName] === 'behind').length,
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
            onNotify(
                t(enabled ? 'extensions.enabledToast' : 'extensions.disabledToast', { name: node.name }),
                'success'
            );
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
                t(result.changed ? 'extensions.updatedToast' : 'extensions.upToDateToast', {
                    name: node.name
                }),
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
        const targets = behindNodes.map((node) => node.dirName);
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
        const seq = ++versionReqRef.current;
        setVersionTarget(node);
        setTags([]);
        setSelectedRef('');
        setTagsLoading(true);
        try {
            const result = await window.electronAPI.getCustomNodeRefs(settings, node.dirName);
            if (seq !== versionReqRef.current) return; // a newer dialog opened
            setTags(result.ok ? result.tags : []);
        } finally {
            if (seq === versionReqRef.current) setTagsLoading(false);
        }
    };

    const handleCheckout = async () => {
        if (!versionTarget || !selectedRef) return;
        setBusy(`checkout:${versionTarget.dirName}`);
        try {
            const result = await window.electronAPI.checkoutCustomNode(
                settings,
                versionTarget.dirName,
                selectedRef
            );
            setVersionTarget(null);
            if (!result.ok) {
                setFailure(describe(result));
                return;
            }
            onNotify(
                t('extensions.checkedOutToast', { name: versionTarget.name, ref: selectedRef }),
                'success'
            );
            onRefresh();
        } finally {
            setBusy('');
        }
    };

    return (
        <div className="h-full flex flex-col px-6 pt-4 pb-6 overflow-hidden">
            <div className="flex items-center gap-2 mb-3">
                <div className="relative">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
                    <input
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder={t('extensions.searchInstalled')}
                        className="ui-field pl-7 w-64"
                    />
                </div>
                <span className="text-xs text-ink-muted">
                    {t('extensions.installedCount', { enabled: enabledCount, total: nodes.length })}
                </span>
                {checking && (
                    <span className="ui-checking flex items-center gap-1 text-xs">
                        <Loader2 size={11} className="animate-spin" /> {t('extensions.checking')}
                    </span>
                )}
                <div className="ml-auto flex items-center gap-2">
                    {comfyRunning && (
                        <span className="flex items-center gap-1 text-xs text-statusWarning">
                            <AlertTriangle size={12} /> {t('extensions.restartHint')}
                        </span>
                    )}
                    <button
                        onClick={() => window.electronAPI.openDirectory('ComfyUI/custom_nodes')}
                        className="ui-btn-secondary px-3 py-1.5"
                    >
                        <FolderOpen size={13} /> {t('extensions.openDir')}
                    </button>
                    <button
                        onClick={openDepsReport}
                        disabled={Boolean(busy) || depsLoading}
                        className="ui-btn-secondary px-3 py-1.5"
                        title={t('extensions.depsTip')}
                        data-tip-placement="top"
                    >
                        {depsLoading ? (
                            <Loader2 size={13} className="animate-spin" />
                        ) : (
                            <ShieldCheck size={13} />
                        )}
                        {t('extensions.depsCheck')}
                    </button>
                    <button onClick={onRefresh} disabled={loading} className="ui-btn-secondary px-3 py-1.5">
                        <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />{' '}
                        {t('extensions.refresh')}
                    </button>
                    <button
                        onClick={() => setBulkOpen(true)}
                        disabled={Boolean(busy) || loading || !behindNodes.length}
                        // Keep the primary accent solid even when there is nothing
                        // to update, so it always matches the active tab colour.
                        className="ui-btn-primary px-3 py-1.5 disabled:opacity-100"
                        title={
                            behindNodes.length
                                ? t('extensions.updateAllTip', { count: behindNodes.length })
                                : t('extensions.noUpdates')
                        }
                        data-tip-placement="top"
                    >
                        {busy === 'bulk' ? (
                            <Loader2 size={13} className="animate-spin" />
                        ) : (
                            <ArrowUpCircle size={13} />
                        )}
                        {t('extensions.updateAll')}
                        {behindNodes.length > 0 && (
                            <span className="ml-0.5 rounded bg-black/20 px-1 text-[10px] leading-4">
                                {behindNodes.length}
                            </span>
                        )}
                    </button>
                </div>
            </div>

            {failure && (
                <div className="mb-3 flex items-start gap-2 rounded-md border border-statusDangerBorder bg-statusDangerSoft px-3 py-2 text-xs text-statusDanger animate-fade-in">
                    <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                    <span className="min-w-0 break-words">{failure}</span>
                    <button
                        onClick={() => setFailure(null)}
                        className="ml-auto text-ink-muted hover:text-ink"
                        aria-label="dismiss"
                    >
                        <X size={13} />
                    </button>
                </div>
            )}

            <div className="flex-1 min-h-0 rounded-lg border border-line bg-surface-card overflow-hidden flex flex-col">
                <div className="flex-1 overflow-auto scrollbar-default">
                    <div
                        className="sticky top-0 z-20 grid items-center gap-3 bg-surface-page px-3 py-2.5 text-[12px] font-bold text-ink-muted border-b border-line"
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
                                        onMouseDown={(event) => startColumnDrag(index, event)}
                                        onDoubleClick={() =>
                                            setColWidths((prev) =>
                                                prev.map((width, i) => {
                                                    const target = index === 1 ? 2 : index;
                                                    return i === target ? COLUMN_DEFAULTS[target] : width;
                                                })
                                            )
                                        }
                                        className="absolute -right-[7px] top-0 z-10 h-full w-[7px] cursor-col-resize transition-colors duration-120 hover:bg-brand/60"
                                    />
                                )}
                            </div>
                        ))}
                    </div>

                    {loading && nodes.length === 0 && (
                        <div className="flex items-center justify-center gap-2 py-16 text-sm text-ink-muted">
                            <Loader2 size={15} className="animate-spin" /> {t('extensions.loading')}
                        </div>
                    )}

                    {!loading &&
                        error &&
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
                                    <p className="text-sm">{t('extensions.listFailed')}</p>
                                    <p className="text-xs text-ink-faint max-w-[520px] text-center break-words">
                                        {text}
                                    </p>
                                    <button onClick={onRefresh} className="ui-btn-secondary px-4 py-1.5">
                                        {t('versions.retry')}
                                    </button>
                                </div>
                            );
                        })()}

                    {!error && !(loading && nodes.length === 0) && filtered.length === 0 && (
                        <div className="flex items-center justify-center py-16 text-sm text-ink-faint">
                            {nodes.length ? t('extensions.noMatch') : t('extensions.emptyInstalled')}
                        </div>
                    )}

                    {pinnedCount > 0 && (
                        <div className="flex items-center gap-1.5 border-b border-line/60 bg-statusWarningSoft px-3 py-1.5 text-[11px] font-semibold text-statusWarning">
                            <ArrowUpCircle size={11} />
                            {t('extensions.groupUpdates', { count: pinnedCount })}
                        </div>
                    )}
                    {ordered.map((node) => (
                        <ExtensionRow
                            key={node.dirName}
                            node={node}
                            gridColumns={gridColumns}
                            busy={busy}
                            updateStatus={updates[node.dirName]}
                            meta={repoMeta[parseRepoSlug(node.remote)]}
                            upstream={upstreamDate(node)}
                            onToggle={handleToggle}
                            onUpdate={handleUpdate}
                            onVersions={openVersions}
                            onUninstall={setUninstallTarget}
                        />
                    ))}
                </div>
            </div>

            <ExtensionDialogs
                depsOpen={depsOpen}
                depsReport={depsReport}
                depsInstalling={depsInstalling}
                onCloseDeps={() => {
                    if (!depsInstalling) setDepsOpen(false);
                }}
                onInstallDeps={installMissingDeps}
                bulkOpen={bulkOpen}
                onCloseBulk={() => setBulkOpen(false)}
                behindCount={behindNodes.length}
                comfyRunning={comfyRunning}
                onConfirmBulk={handleUpdateAll}
                uninstallTarget={uninstallTarget}
                onCloseUninstall={() => setUninstallTarget(null)}
                onConfirmUninstall={handleUninstall}
                versionTarget={versionTarget}
                onCloseVersions={() => setVersionTarget(null)}
                onConfirmCheckout={handleCheckout}
                tagsLoading={tagsLoading}
                tags={tags}
                selectedRef={selectedRef}
                onSelectRef={setSelectedRef}
            />
        </div>
    );
};

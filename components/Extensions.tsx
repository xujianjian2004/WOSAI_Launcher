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
import { Notify } from './ExtensionsShared';
import { ExtensionDialogs } from './ExtensionDialogs';
import { ExtensionRow } from './ExtensionRow';
import { ExtensionColumnHeader } from './ExtensionColumnHeader';
import { ExtensionListStates } from './ExtensionListStates';
import { useColumnResize } from '../hooks/useColumnResize';

export const InstalledExtensions: React.FC<{
    settings: AppSettings;
    nodes: CustomNodeInfo[];
    loading: boolean;
    error: { code: string; message?: string } | null;
    onRefresh: () => void;
    onNotify: Notify;
    comfyRunning?: boolean;
    restartRequired?: boolean;
    onExtensionChanged?: () => void;
}> = ({
    settings,
    nodes,
    loading,
    error,
    onRefresh,
    onNotify,
    comfyRunning,
    restartRequired,
    onExtensionChanged
}) => {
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
    // Same guard for update checks: a slow network pass started before an update
    // must not overwrite the optimistic "current" state afterwards.
    const checkReqRef = useRef(0);

    // P1-6 GitHub metadata mirror: cache paints instantly, refresh streams in.
    const [repoMeta, setRepoMeta] = useState<Record<string, RepoMeta>>(readMirror);

    const { gridColumns, startColumnDrag, resetColumn } = useColumnResize();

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
            const seq = ++checkReqRef.current;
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
            if (!items.length) {
                setUpdates({});
                setChecking(false);
                return;
            }
            setChecking(true);
            try {
                const result = await window.electronAPI.checkCustomNodeUpdates(settings, items);
                if (seq !== checkReqRef.current) return; // superseded by a newer pass
                if (!result.ok) return;
                const next: Record<string, 'behind' | 'current' | 'unknown' | 'unreachable'> = {};
                for (const [dirName, value] of Object.entries(result.updates)) next[dirName] = value.status;
                setUpdates(next);
            } finally {
                if (seq === checkReqRef.current) setChecking(false);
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
            onExtensionChanged?.();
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
            // Flip the row to "latest" immediately; the re-check keeps it there
            // from cache (marked by the main process) instead of waiting on the
            // network to answer.
            setUpdates((prev) => ({ ...prev, [node.dirName]: 'current' }));
            onNotify(
                t(result.changed ? 'extensions.updatedToast' : 'extensions.upToDateToast', {
                    name: node.name
                }),
                'success'
            );
            if (result.changed) onExtensionChanged?.();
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
            // Every target that did not fail is now at the fetched remote tip
            // (including already-up-to-date ones), so drop their pinned badges now.
            const failedNames = new Set((result.failed || []).map((item) => item.dirName));
            setUpdates((prev) => {
                const next = { ...prev };
                for (const dirName of targets) {
                    if (!failedNames.has(dirName)) next[dirName] = 'current';
                }
                return next;
            });
            onNotify(t('extensions.bulkDone', { count: updated }), 'success');
            if (result.failed && result.failed.length) {
                setFailure(t('extensions.bulkFailed', { count: result.failed.length }));
            }
            if (updated > 0) onExtensionChanged?.();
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
            onExtensionChanged?.();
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
            onExtensionChanged?.();
            onRefresh();
        } finally {
            setBusy('');
        }
    };

    return (
        <div className="h-full flex flex-col px-6 pt-4 pb-6 overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 mb-3">
                <div className="relative">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
                    <input
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder={t('extensions.searchInstalled')}
                        className="ui-field pl-7 w-64"
                    />
                </div>
                {!(loading && !nodes.length) && (
                    <span className="text-xs text-ink-muted">
                        {t('extensions.installedCount', { enabled: enabledCount, total: nodes.length })}
                    </span>
                )}
                {checking && (
                    <span className="ui-checking flex items-center gap-1 text-xs">
                        <Loader2 size={11} className="animate-spin" /> {t('extensions.checking')}
                    </span>
                )}
                <div className="ml-auto flex items-center gap-2">
                    {comfyRunning && restartRequired && (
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
                        className="ui-btn-primary px-3 py-1.5"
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
                        aria-label={t('common.close')}
                    >
                        <X size={13} />
                    </button>
                </div>
            )}

            <div className="flex-1 min-h-0 rounded-lg border border-line bg-surface-card overflow-hidden flex flex-col">
                <div className="flex-1 overflow-auto scrollbar-default">
                    <ExtensionColumnHeader
                        gridColumns={gridColumns}
                        onDrag={startColumnDrag}
                        onReset={resetColumn}
                    />

                    <ExtensionListStates
                        loading={loading}
                        error={error}
                        nodeCount={nodes.length}
                        filteredCount={filtered.length}
                        pinnedCount={pinnedCount}
                        query={query}
                        onClearQuery={() => setQuery('')}
                        onRefresh={onRefresh}
                    />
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

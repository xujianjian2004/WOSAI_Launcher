import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    RefreshCw,
    ExternalLink,
    X,
    AlertTriangle,
    Cpu,
    Puzzle,
    PackagePlus,
    ShieldCheck
} from 'lucide-react';
import { AppSettings, CustomNodeInfo, VersionInfo } from '../types';
import { fetchAllVersions, getRepoInfo, commitUrl, RepoInfo } from '../services/githubService';
import { useTranslation } from '../i18n';
import { InstalledExtensions } from './Extensions';
import { ExtensionStore } from './ExtensionStore';
import { UpgradePanel } from './UpgradePanel';
import { VersionRow } from './VersionRow';
import { errorMessage } from '../services/errorText';

interface VersionsProps {
    onUpdate: (version: VersionInfo) => void;
    currentVersionId: string;
    isUpdating: boolean;
    useProxy: boolean;
    onProxyToggle: (enabled: boolean) => void;
    localVersion?: { hash: string; fullHash: string; date: string };
    settings: AppSettings;
    comfyRunning?: boolean;
    onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
    /** Deep link from the dashboard footer: open this kernel tab once. */
    initialChannel?: 'stable' | 'dev' | null;
    onInitialChannelConsumed?: () => void;
}

// Top level sections: the ComfyUI kernel itself, the installed extensions and
// the store of new ones.
const TOP_TABS = [
    { id: 'kernel', labelKey: 'extensions.tabKernel', icon: Cpu },
    { id: 'installed', labelKey: 'extensions.tabInstalled', icon: Puzzle },
    { id: 'store', labelKey: 'extensions.tabStore', icon: PackagePlus },
    { id: 'upgrade', labelKey: 'versions.tabUpgrade', icon: ShieldCheck }
] as const;

type TopTab = (typeof TOP_TABS)[number]['id'];

// The dev list can hold thousands of commits. Rendering every row made the
// whole table re-render on each state change (switching, log entries), which
// froze the UI, so rows are rendered in pages and memoised.
const PAGE_SIZE = 200;

export const Versions: React.FC<VersionsProps> = ({
    onUpdate,
    currentVersionId,
    isUpdating,
    useProxy,
    onProxyToggle,
    localVersion,
    settings,
    comfyRunning,
    onNotify,
    initialChannel,
    onInitialChannelConsumed
}) => {
    const { t } = useTranslation();
    const [topTab, setTopTab] = useState<TopTab>('kernel');
    const [activeTab, setActiveTab] = useState<'stable' | 'dev'>(initialChannel ?? 'stable');
    const [stableVersions, setStableVersions] = useState<VersionInfo[]>([]);
    const [devVersions, setDevVersions] = useState<VersionInfo[]>([]);
    const [loading, setLoading] = useState(false);
    const [repoInfo, setRepoInfo] = useState<RepoInfo | null>(null);
    const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
    const [pendingSwitch, setPendingSwitch] = useState<VersionInfo | null>(null);
    const [switchingId, setSwitchingId] = useState<string | null>(null);

    // Installed extensions are shared with the store so it can mark installed
    // nodes without a second (expensive) directory scan.
    const [nodes, setNodes] = useState<CustomNodeInfo[]>([]);
    const [nodesLoading, setNodesLoading] = useState(false);
    const [nodesError, setNodesError] = useState<{ code: string; message?: string } | null>(null);

    const refreshNodes = useCallback(async () => {
        if (!window.electronAPI?.listCustomNodes) return;
        setNodesLoading(true);
        setNodesError(null);
        try {
            const result = await window.electronAPI.listCustomNodes(settings);
            if (!result.ok) {
                setNodes([]);
                setNodesError({ code: result.code || 'FAILED', message: result.message });
                return;
            }
            setNodes(result.items);
        } catch (error: unknown) {
            setNodesError({ code: 'FAILED', message: errorMessage(error) });
        } finally {
            setNodesLoading(false);
        }
    }, [settings]);

    useEffect(() => {
        refreshNodes();
    }, [refreshNodes]);

    // Already-mounted case (user was on this page when the jump fired): apply the
    // requested channel once per request, then let the parent clear it. Manual
    // tab picks afterwards are never overwritten.
    const appliedJump = useRef<'stable' | 'dev' | null>(null);
    useEffect(() => {
        if (!initialChannel) {
            appliedJump.current = null;
            return;
        }
        if (appliedJump.current === initialChannel) return;
        appliedJump.current = initialChannel;
        setTopTab('kernel');
        setActiveTab(initialChannel);
        onInitialChannelConsumed?.();
    }, [initialChannel, onInitialChannelConsumed]);

    // Sliding thumb of the top tab bar: measured, so labels keep their width.
    const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const [thumb, setThumb] = useState({ left: 0, width: 0 });

    useEffect(() => {
        const measure = () => {
            const index = TOP_TABS.findIndex((tab) => tab.id === topTab);
            const element = tabRefs.current[index];
            if (element) setThumb({ left: element.offsetLeft, width: element.offsetWidth });
        };
        measure();
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
    }, [topTab]);

    // Get current display list based on active tab
    const versions = activeTab === 'stable' ? stableVersions : devVersions;
    const visibleVersions = versions.slice(0, visibleCount);

    // Reset the paging window whenever the shown list changes
    useEffect(() => {
        setVisibleCount(PAGE_SIZE);
    }, [activeTab, stableVersions, devVersions]);

    // Unified refresh - fetches both lists at once.
    // `silent` skips the loading spinner so a background refresh can update the
    // lists in place without blanking the already-shown (cached) rows.
    const refreshAll = async (force = false, silent = false) => {
        if (!silent) setLoading(true);
        try {
            const { stable, dev } = await fetchAllVersions(force, settings);
            setStableVersions(stable);
            setDevVersions(dev);
        } catch (error) {
            console.error('[Versions] Error in refreshAll:', error);
        } finally {
            if (!silent) setLoading(false);
        }
    };

    // On mount: paint the cached list instantly, then force a background refresh
    // once so the version list reflects the latest remote master/tags without the
    // user having to click 刷新.
    // Mount-only initial load; read the latest callbacks/settings via a ref so
    // an inline prop identity change cannot re-trigger the network refresh.
    const initialDeps = useRef({ refreshAll, settings });
    initialDeps.current = { refreshAll, settings };
    useEffect(() => {
        initialDeps.current.refreshAll(false);
        initialDeps.current.refreshAll(true, true);
        getRepoInfo(initialDeps.current.settings)
            .then(setRepoInfo)
            .catch((error) => console.error('[Versions] Repo info failed:', error));
    }, []);

    // Track which row is being switched so the row itself shows progress.
    useEffect(() => {
        if (!isUpdating) {
            setSwitchingId(null);
            return;
        }
        if (pendingSwitch) setSwitchingId(pendingSwitch.id);
    }, [isUpdating, pendingSwitch]);

    const requestSwitch = (version: VersionInfo) => {
        if (isUpdating) return;
        setPendingSwitch(version);
    };

    const confirmSwitch = () => {
        if (!pendingSwitch) return;
        const target = pendingSwitch;
        setPendingSwitch(null);
        onUpdate(target);
    };

    const listFailed = versions.length === 1 && versions[0].id === 'Error';
    const currentHash = localVersion?.hash || currentVersionId;
    const displayHash =
        !currentHash || currentHash === 'Error' || currentHash === 'Unknown'
            ? t('dashboard.versionUnknown')
            : currentHash;

    return (
        <div className="h-full flex flex-col bg-surface-page text-ink-bright overflow-hidden">
            {/* Section switcher */}
            <div className="px-6 pt-4">
                <div className="ui-tabs" role="tablist" aria-label={t('versions.title')}>
                    <span
                        aria-hidden
                        className="ui-tab-thumb"
                        style={
                            {
                                '--tab-left': `${thumb.left}px`,
                                '--tab-width': `${thumb.width}px`,
                                opacity: thumb.width ? 1 : 0
                            } as React.CSSProperties
                        }
                    />
                    {TOP_TABS.map((tab, index) => {
                        const Icon = tab.icon;
                        return (
                            <button
                                key={tab.id}
                                role="tab"
                                aria-selected={topTab === tab.id}
                                ref={(element) => {
                                    tabRefs.current[index] = element;
                                }}
                                onClick={() => setTopTab(tab.id)}
                                className={`ui-tab ${topTab === tab.id ? 'is-active' : ''}`}
                            >
                                <Icon size={14} />
                                {t(tab.labelKey)}
                            </button>
                        );
                    })}
                </div>
            </div>

            {topTab === 'upgrade' && (
                <div className="mt-3 animate-fade-in">
                    <UpgradePanel settings={settings} onNotify={onNotify} />
                </div>
            )}
            {topTab === 'installed' && (
                <InstalledExtensions
                    settings={settings}
                    nodes={nodes}
                    loading={nodesLoading}
                    error={nodesError}
                    onRefresh={refreshNodes}
                    onNotify={(text, tone) => onNotify?.(text, tone)}
                    comfyRunning={comfyRunning}
                />
            )}

            {topTab === 'store' && (
                <ExtensionStore
                    settings={settings}
                    nodes={nodes}
                    onRefresh={refreshNodes}
                    onNotify={(text, tone) => onNotify?.(text, tone)}
                    comfyRunning={comfyRunning}
                />
            )}

            {topTab === 'kernel' && (
                <>
                    {/* Header Section */}
                    <div className="px-6 pt-4">
                        <div className="flex justify-between items-start mb-4">
                            <div>
                                <div className="flex items-center gap-2 mb-1">
                                    <span className="text-ink-muted text-sm">{t('versions.remoteUrl')}:</span>
                                    <a
                                        href={
                                            repoInfo?.url
                                                ? commitUrl(repoInfo, '').replace(/\/commit\/$/, '')
                                                : 'https://github.com/comfyanonymous/ComfyUI'
                                        }
                                        target="_blank"
                                        rel="noreferrer"
                                        className="tabular-nums text-sm text-brandInk hover:underline flex items-center gap-1"
                                    >
                                        {repoInfo?.url || 'https://github.com/comfyanonymous/ComfyUI'}{' '}
                                        <ExternalLink size={10} />
                                    </a>
                                </div>
                                <div className="flex items-center gap-2 mb-1">
                                    <span className="text-ink-muted text-sm">
                                        {t('versions.currentBranch')}:
                                    </span>
                                    <span className="tabular-nums text-sm text-ink">
                                        {repoInfo?.branch || 'master'}
                                    </span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className="text-ink-muted text-sm">
                                        {t('versions.currentVersion')}:
                                    </span>
                                    <span
                                        className={`tabular-nums text-sm transition-colors duration-150 ${isUpdating ? 'text-yellow-400' : 'text-statusSuccessInk'}`}
                                        title={`${t('versions.tipFullHash')}: ${localVersion?.fullHash || currentVersionId}`}
                                    >
                                        {displayHash}
                                    </span>
                                    {localVersion?.date && (
                                        <span
                                            className={`text-sm transition-colors duration-150 ${isUpdating ? 'text-yellow-400' : 'text-statusSuccessInk'}`}
                                        >
                                            {localVersion.date}
                                        </span>
                                    )}
                                    {isUpdating && (
                                        <span className="text-yellow-400 text-sm animate-fade-in">
                                            ({t('versions.updating')})
                                        </span>
                                    )}
                                </div>
                            </div>

                            <div className="flex gap-2 items-center">
                                <button
                                    onClick={() => refreshAll(true)}
                                    disabled={loading}
                                    className="px-3 py-1.5 bg-surface-card hover:bg-wash border border-line-strong rounded text-xs transition-[background-color,border-color,color,transform] duration-150 active:scale-95 disabled:opacity-45"
                                >
                                    {t('versions.refresh')}
                                </button>

                                {/* GitHub proxy — the remedy for slow version lists */}
                                <button
                                    onClick={() => onProxyToggle(!useProxy)}
                                    className={`px-3 py-1.5 border rounded text-xs transition-[background-color,border-color,color] duration-150 ${
                                        useProxy
                                            ? 'bg-blue-600/15 border-blue-600/50 text-blue-300'
                                            : 'bg-surface-card hover:bg-wash border-line-strong text-ink-muted'
                                    }`}
                                    title={useProxy ? t('versions.proxyOnTip') : t('versions.proxyOffTip')}
                                    data-tip-placement="top"
                                    aria-pressed={useProxy}
                                >
                                    {useProxy ? t('versions.proxyOn') : t('versions.proxyOff')}
                                </button>
                            </div>
                        </div>

                        {/* Tab Switcher */}
                        <div className="flex items-end gap-1 border-b border-line">
                            <button
                                onClick={() => setActiveTab('stable')}
                                aria-selected={activeTab === 'stable'}
                                role="tab"
                                className={`px-6 py-2 text-sm font-medium rounded-t-lg transition-[background-color,color] duration-150 relative top-[1px] ${
                                    activeTab === 'stable'
                                        ? 'bg-surface-card text-ink-bright font-semibold border-t border-l border-r border-line-strong'
                                        : 'bg-transparent text-ink-faint hover:text-ink'
                                }`}
                            >
                                {t('versions.stable')}
                            </button>
                            <button
                                onClick={() => setActiveTab('dev')}
                                aria-selected={activeTab === 'dev'}
                                role="tab"
                                className={`px-6 py-2 text-sm font-medium rounded-t-lg transition-[background-color,color] duration-150 relative top-[1px] ${
                                    activeTab === 'dev'
                                        ? 'bg-surface-card text-ink-bright font-semibold border-t border-l border-r border-line-strong'
                                        : 'bg-transparent text-ink-faint hover:text-ink'
                                }`}
                            >
                                {t('versions.dev')}
                            </button>
                        </div>
                    </div>

                    {/* Table Data Grid */}
                    <div className="flex-1 px-6 pb-6 overflow-hidden flex flex-col">
                        <div className="bg-surface-card border border-line rounded-b-lg rounded-tr-lg flex flex-col h-full shadow-inner overflow-hidden">
                            {/* pr-2 + scrollbar-gutter keeps the header columns on the
                        same x as the rows, which sit inside a stable-gutter
                        scroller. */}
                            <div className="grid grid-cols-[150px_minmax(0,1fr)_176px_96px] bg-surface-page/50 py-3 pr-2 text-xs font-bold text-ink-muted border-b border-line">
                                <div className="pl-4">{t('versions.colId')}</div>
                                <div>{t('versions.colContent')}</div>
                                <div>{t('versions.colDate')}</div>
                                <div className="pr-2 text-center">{t('versions.colAction')}</div>
                            </div>
                            {/* Refresh progress: the list stays readable while it updates */}
                            {loading && (
                                <div className="h-0.5 w-full overflow-hidden bg-surface-hover/40">
                                    <div
                                        className="h-full w-1/3 bg-blue-500"
                                        style={{
                                            animation: 'ui-progress 1.1s var(--ease-standard) infinite'
                                        }}
                                    />
                                </div>
                            )}
                            <div className="overflow-x-auto overflow-y-auto flex-1 scrollbar-default bg-surface-inset [scrollbar-gutter:stable]">
                                {listFailed ? (
                                    <div className="flex flex-col items-center justify-center h-full gap-3 text-ink-muted animate-fade-up">
                                        <AlertTriangle size={22} className="text-amber-400" />
                                        <p className="text-sm">{t('versions.loadFailed')}</p>
                                        {versions[0]?.message && (
                                            <p className="max-w-md text-center text-xs leading-5 text-ink-faint break-words">
                                                {versions[0].message}
                                            </p>
                                        )}
                                        <button
                                            onClick={() => refreshAll(true)}
                                            className="ui-btn-secondary px-4 py-1.5"
                                        >
                                            {t('versions.retry')}
                                        </button>
                                    </div>
                                ) : versions.length === 0 && !loading ? (
                                    <div className="flex items-center justify-center h-full text-ink-faint text-sm">
                                        {t('versions.empty')}
                                    </div>
                                ) : (
                                    <table className="w-full table-fixed border-collapse">
                                        <colgroup>
                                            <col className="w-[150px]" />
                                            <col />
                                            <col className="w-[176px]" />
                                            <col className="w-[96px]" />
                                        </colgroup>
                                        <tbody>
                                            {visibleVersions.map((ver) => {
                                                // Match by short hash (7 chars) or full hash
                                                const isCurrent = !!(
                                                    ver.id === currentVersionId ||
                                                    (localVersion?.fullHash &&
                                                        ver.fullId === localVersion.fullHash) ||
                                                    (localVersion?.hash && ver.id === localVersion.hash)
                                                );

                                                return (
                                                    <VersionRow
                                                        key={ver.id + ver.date}
                                                        ver={ver}
                                                        isCurrent={isCurrent}
                                                        repoInfo={repoInfo}
                                                        onUpdate={requestSwitch}
                                                        disabled={isUpdating}
                                                        switching={switchingId === ver.id}
                                                    />
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                )}
                                {!loading && !listFailed && versions.length > visibleVersions.length && (
                                    <div className="flex justify-center py-3">
                                        <button
                                            onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
                                            className="px-4 py-1.5 bg-surface-card hover:bg-wash border border-line-strong rounded text-xs text-ink-soft transition-[background-color,border-color,color] duration-150"
                                        >
                                            {t('versions.loadMore')} ({visibleVersions.length}/
                                            {versions.length})
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </>
            )}

            {/* Switch confirmation */}
            {pendingSwitch && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-backdrop-in"
                    onClick={() => setPendingSwitch(null)}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label={t('versions.switchTitle')}
                        className="w-[460px] rounded-xl border border-line bg-surface-card shadow-2xl animate-modal-in"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="flex items-center justify-between px-5 py-3 border-b border-line">
                            <div className="flex items-center gap-2 text-ink-bright font-semibold">
                                <RefreshCw size={16} className="text-blue-500" />
                                {t('versions.switchTitle')}
                            </div>
                            <button
                                onClick={() => setPendingSwitch(null)}
                                className="text-ink-faint hover:text-ink-soft transition-colors"
                                aria-label={t('common.cancel')}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <div className="px-5 py-4 space-y-2 text-sm">
                            <p className="text-ink-soft">
                                {t('versions.switchDesc', { id: pendingSwitch.id })}
                            </p>
                            <p
                                className="text-ink-muted text-xs truncate"
                                title={
                                    pendingSwitch.message
                                        ? `${t('versions.tipCommit')}: ${pendingSwitch.message}`
                                        : undefined
                                }
                            >
                                {pendingSwitch.message}
                            </p>
                            {comfyRunning && (
                                <p className="flex items-start gap-1.5 text-xs text-amber-400">
                                    <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                                    {t('versions.switchRunningWarning')}
                                </p>
                            )}
                            <p className="text-ink-faint text-xs">{t('versions.switchDepsHint')}</p>
                        </div>

                        <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">
                            <button
                                onClick={() => setPendingSwitch(null)}
                                className="ui-btn-secondary px-4 py-1.5"
                            >
                                {t('common.cancel')}
                            </button>
                            <button onClick={confirmSwitch} autoFocus className="ui-btn-primary px-4 py-1.5">
                                {t('versions.switchConfirm')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

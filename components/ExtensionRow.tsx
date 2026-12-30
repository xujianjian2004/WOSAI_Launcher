import React from 'react';
import { ExternalLink, Loader2, Trash2 } from 'lucide-react';
import { CustomNodeInfo } from '../types';
import { useTranslation } from '../i18n';
import { safeHttpUrl, remoteToWebUrl } from '../services/safeUrl';
import { RepoMeta, metaFlags } from '../services/repoMetaService';

export const ExtensionRow: React.FC<{
    node: CustomNodeInfo;
    gridColumns: string;
    busy: string;
    updateStatus?: 'behind' | 'current' | 'unknown' | 'unreachable';
    meta?: RepoMeta;
    upstream: string;
    onToggle: (node: CustomNodeInfo, enabled: boolean) => void;
    onUpdate: (node: CustomNodeInfo) => void;
    onVersions: (node: CustomNodeInfo) => void;
    onUninstall: (node: CustomNodeInfo) => void;
}> = ({
    node,
    gridColumns,
    busy,
    updateStatus,
    meta,
    upstream,
    onToggle,
    onUpdate,
    onVersions,
    onUninstall
}) => {
    const { t } = useTranslation();

    const toggling = busy === `toggle:${node.dirName}`;
    const updating = busy === `update:${node.dirName}`;
    const removing = busy === `remove:${node.dirName}`;
    const flags = metaFlags(meta, Boolean(node.remote));
    const dateTip = [
        upstream && `${t('extensions.metaUpstream')}: ${upstream}`,
        node.date && `${t('extensions.metaLocal')}: ${node.date}`,
        meta && !meta.notFound && meta.stars ? `★ ${meta.stars}` : '',
        meta?.archived ? t('extensions.metaArchived') : ''
    ]
        .filter(Boolean)
        .join(' · ');
    const repoWeb = remoteToWebUrl(node.remote);
    const repoHref = safeHttpUrl(repoWeb);
    const repoText = repoWeb.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^(www\.)?github\.com\//i, '');
    return (
        <div
            key={node.dirName}
            className={`grid items-center gap-3 px-3 py-2 border-b border-line/60 text-sm transition-colors duration-150 hover:bg-wash ${node.enabled ? '' : 'opacity-60'}`}
            style={{ gridTemplateColumns: gridColumns }}
        >
            <div className="pl-1">
                <button
                    role="switch"
                    aria-checked={node.enabled}
                    aria-label={node.name}
                    disabled={Boolean(busy)}
                    onClick={() => onToggle(node, !node.enabled)}
                    className={`ui-toggle-sm ${toggling ? 'opacity-50' : ''}`}
                />
            </div>
            <div className="flex min-w-0 items-center gap-1.5">
                <div className="truncate text-ink-bright" title={node.name}>
                    {node.name}
                </div>
                {flags.orphaned && (
                    <span
                        className="shrink-0 rounded border border-amber-500/40 bg-amber-500/10 px-1 text-[10px] leading-4 text-amber-500"
                        title={t('extensions.metaOrphanedTip')}
                    >
                        {t('extensions.metaOrphaned')}
                    </span>
                )}
                {!flags.orphaned && flags.fresh && (
                    <span
                        className="shrink-0 rounded border border-green-500/40 bg-green-500/10 px-1 text-[10px] leading-4 text-statusSuccess"
                        title={t('extensions.metaActiveTip')}
                    >
                        {t('extensions.metaActive')}
                    </span>
                )}
            </div>
            <div className="min-w-0">
                {repoHref ? (
                    <a
                        href={repoHref}
                        target="_blank"
                        rel="noreferrer"
                        title={repoText}
                        className="group/repo flex items-center gap-1 text-[12px] text-brandInk hover:underline"
                    >
                        <span className="truncate">{repoText}</span>
                        <ExternalLink
                            size={10}
                            className="shrink-0 opacity-0 transition-opacity duration-120 group-hover/repo:opacity-70"
                        />
                    </a>
                ) : (
                    <span className="text-[12px] text-ink-faint">—</span>
                )}
            </div>
            <div
                className="min-w-0 truncate text-[12px] tabular-nums text-ink-muted"
                title={node.message ? `${t('extensions.commitMessage')}: ${node.message}` : undefined}
            >
                {node.hash || '—'}
            </div>
            <div className="tabular-nums text-[12px] text-ink-muted truncate" title={dateTip || undefined}>
                {upstream || node.date || '—'}
            </div>
            <div className="flex items-center justify-end gap-1">
                {node.isGit ? (
                    <>
                        {updateStatus === 'behind' ? (
                            <button
                                onClick={() => onUpdate(node)}
                                disabled={Boolean(busy)}
                                className="ui-btn-ghost whitespace-nowrap px-2 py-1 text-[12px] font-medium text-statusDanger hover:text-statusDanger"
                                title={t('extensions.hasUpdate')}
                                data-tip-placement="top"
                            >
                                {updating ? <Loader2 size={12} className="animate-spin" /> : null}
                                {t('extensions.update')}
                            </button>
                        ) : updateStatus === 'current' ? (
                            <span className="whitespace-nowrap px-2 py-1 text-[12px] text-ink-faint">
                                {t('extensions.latest')}
                            </span>
                        ) : updateStatus === 'unreachable' ? (
                            <span
                                className="whitespace-nowrap px-2 py-1 text-[12px] text-amber-500"
                                title={t('extensions.unreachableHint')}
                            >
                                ? {t('extensions.unreachable')}
                            </span>
                        ) : (
                            <span className="whitespace-nowrap px-2 py-1 text-[12px] text-ink-fainter">
                                —
                            </span>
                        )}
                        <button
                            onClick={() => onVersions(node)}
                            disabled={Boolean(busy)}
                            className="ui-btn-ghost whitespace-nowrap px-2 py-1 text-[12px]"
                        >
                            {t('extensions.switchVersion')}
                        </button>
                    </>
                ) : (
                    <span className="px-2 text-[12px] text-ink-faint">{t('extensions.localOnly')}</span>
                )}
                <button
                    onClick={() => onUninstall(node)}
                    disabled={Boolean(busy)}
                    className="ui-btn-ghost px-2 py-1 text-[11px] text-ink-muted hover:text-statusDanger"
                    title={t('extensions.uninstall')}
                    data-tip-placement="top"
                >
                    {removing ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                </button>
            </div>
        </div>
    );
};

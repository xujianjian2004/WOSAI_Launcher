import React from 'react';
import {
    AlertTriangle,
    ArrowUpCircle,
    Loader2,
    PackagePlus,
    RefreshCw,
    ShieldCheck,
    Trash2
} from 'lucide-react';
import { CustomNodeInfo, DependencyReport } from '../types';
import { useTranslation } from '../i18n';
import { Dialog } from './ExtensionsShared';

export interface ExtensionDialogsProps {
    depsOpen: boolean;
    depsReport: DependencyReport | null;
    depsInstalling: boolean;
    onCloseDeps: () => void;
    onInstallDeps: () => void;
    bulkOpen: boolean;
    onCloseBulk: () => void;
    behindCount: number;
    comfyRunning?: boolean;
    onConfirmBulk: () => void;
    uninstallTarget: CustomNodeInfo | null;
    onCloseUninstall: () => void;
    onConfirmUninstall: () => void;
    versionTarget: CustomNodeInfo | null;
    onCloseVersions: () => void;
    onConfirmCheckout: () => void;
    tagsLoading: boolean;
    tags: string[];
    selectedRef: string;
    onSelectRef: (tag: string) => void;
}

export const ExtensionDialogs: React.FC<ExtensionDialogsProps> = ({
    depsOpen,
    depsReport,
    depsInstalling,
    onCloseDeps,
    onInstallDeps,
    bulkOpen,
    onCloseBulk,
    behindCount,
    comfyRunning,
    onConfirmBulk,
    uninstallTarget,
    onCloseUninstall,
    onConfirmUninstall,
    versionTarget,
    onCloseVersions,
    onConfirmCheckout,
    tagsLoading,
    tags,
    selectedRef,
    onSelectRef
}) => {
    const { t } = useTranslation();
    return (
        <>
            {depsOpen && depsReport && (
                <Dialog
                    title={t('extensions.depsTitle')}
                    icon={<ShieldCheck size={16} className="text-brandInk" />}
                    onClose={onCloseDeps}
                    footer={
                        <>
                            <button
                                onClick={onCloseDeps}
                                disabled={depsInstalling}
                                className="ui-btn-secondary px-4 py-1.5"
                            >
                                {t('common.cancel')}
                            </button>
                            <button
                                onClick={onInstallDeps}
                                disabled={depsInstalling || !(depsReport.uniqueSpecs || []).length}
                                className="ui-btn-primary px-4 py-1.5"
                                autoFocus
                            >
                                {depsInstalling ? (
                                    <Loader2 size={13} className="animate-spin" />
                                ) : (
                                    <PackagePlus size={13} />
                                )}
                                {t('extensions.depsInstall', {
                                    count: (depsReport.uniqueSpecs || []).length
                                })}
                            </button>
                        </>
                    }
                >
                    {!depsReport.ok ? (
                        <p className="text-sm text-statusDanger">{t('extensions.depsFailed')}</p>
                    ) : depsReport.nodes.length === 0 ? (
                        <p className="text-sm text-ink-soft">
                            {t('extensions.depsClean', { checked: depsReport.checked || 0 })}
                        </p>
                    ) : (
                        <p className="text-sm text-ink-soft">
                            {t('extensions.depsSummary', {
                                nodes: depsReport.nodes.length,
                                count: (depsReport.uniqueSpecs || []).length
                            })}
                        </p>
                    )}
                    {depsReport.ok && depsReport.nodes.length > 0 && (
                        <div className="max-h-64 divide-y divide-line/70 overflow-y-auto scrollbar-default rounded-md border border-line">
                            {depsReport.nodes.slice(0, 40).map((node) => (
                                <div key={node.dirName} className="px-3 py-2">
                                    <div className="flex items-center gap-2 text-xs text-ink">
                                        <span className="truncate">{node.name}</span>
                                        <span className="shrink-0 text-[11px] text-ink-faint">
                                            {t('extensions.depsMissingCount', { count: node.missing.length })}
                                        </span>
                                    </div>
                                    <div className="mt-1 flex flex-wrap gap-1">
                                        {node.missing.slice(0, 8).map((item) => (
                                            <span
                                                key={item.name}
                                                className="rounded bg-surface-page/60 px-1.5 py-0.5 tabular-nums text-[10px] text-ink-muted"
                                            >
                                                {item.spec || item.name}
                                            </span>
                                        ))}
                                        {node.missing.length > 8 && (
                                            <span className="text-[10px] text-ink-faint">
                                                +{node.missing.length - 8}
                                            </span>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                    {depsInstalling && (
                        <p className="flex items-center gap-2 text-[11px] text-ink-muted">
                            <Loader2 size={12} className="animate-spin" /> {t('extensions.depsInstalling')}
                        </p>
                    )}
                </Dialog>
            )}

            {bulkOpen && (
                <Dialog
                    title={t('extensions.bulkTitle')}
                    icon={<ArrowUpCircle size={16} className="text-brandInk" />}
                    onClose={onCloseBulk}
                    footer={
                        <>
                            <button onClick={onCloseBulk} className="ui-btn-secondary px-4 py-1.5">
                                {t('common.cancel')}
                            </button>
                            <button onClick={onConfirmBulk} className="ui-btn-primary px-4 py-1.5" autoFocus>
                                {t('extensions.confirmBulk')}
                            </button>
                        </>
                    }
                >
                    <p className="text-ink-soft">{t('extensions.bulkDesc', { count: behindCount })}</p>
                    {comfyRunning && (
                        <p className="flex items-start gap-1.5 text-xs text-statusWarning">
                            <AlertTriangle size={12} className="mt-0.5 shrink-0" />{' '}
                            {t('extensions.bulkRunningWarn')}
                        </p>
                    )}
                    <p className="text-xs text-ink-faint">{t('extensions.bulkSkip')}</p>
                </Dialog>
            )}

            {uninstallTarget && (
                <Dialog
                    title={t('extensions.uninstallTitle')}
                    icon={<Trash2 size={16} className="text-statusDanger" />}
                    onClose={onCloseUninstall}
                    footer={
                        <>
                            <button onClick={onCloseUninstall} className="ui-btn-secondary px-4 py-1.5">
                                {t('common.cancel')}
                            </button>
                            <button
                                onClick={onConfirmUninstall}
                                className="ui-btn-danger px-4 py-1.5"
                                autoFocus
                            >
                                {t('extensions.confirmUninstall')}
                            </button>
                        </>
                    }
                >
                    <p className="text-ink-soft">
                        {t('extensions.uninstallDesc', { name: uninstallTarget.name })}
                    </p>
                    <p className="text-xs text-ink-faint">{t('extensions.uninstallRestore')}</p>
                </Dialog>
            )}

            {versionTarget && (
                <Dialog
                    title={t('extensions.versionTitle', { name: versionTarget.name })}
                    icon={<RefreshCw size={16} className="text-brandInk" />}
                    onClose={onCloseVersions}
                    footer={
                        <>
                            <button onClick={onCloseVersions} className="ui-btn-secondary px-4 py-1.5">
                                {t('common.cancel')}
                            </button>
                            <button
                                onClick={onConfirmCheckout}
                                disabled={!selectedRef}
                                className="ui-btn-primary px-4 py-1.5"
                            >
                                {t('extensions.confirmSwitch')}
                            </button>
                        </>
                    }
                >
                    {tagsLoading ? (
                        <div className="flex items-center gap-2 text-sm text-ink-muted py-6 justify-center">
                            <Loader2 size={14} className="animate-spin" /> {t('extensions.loading')}
                        </div>
                    ) : tags.length === 0 ? (
                        <p className="text-sm text-ink-muted py-4 text-center">{t('extensions.noTags')}</p>
                    ) : (
                        <div className="max-h-64 overflow-y-auto scrollbar-default rounded-md border border-line divide-y divide-line/70">
                            {tags.map((tag) => (
                                <button
                                    key={tag}
                                    onClick={() => onSelectRef(tag)}
                                    className={`w-full flex items-center gap-2 px-3 py-2 text-left text-xs tabular-nums transition-colors duration-120 ${selectedRef === tag ? 'bg-brandSoft text-ink-bright' : 'text-ink-soft hover:bg-wash'}`}
                                >
                                    <span
                                        className={`w-3 h-3 rounded-full border ${selectedRef === tag ? 'border-brand bg-brand' : 'border-line-strong'}`}
                                    />
                                    {tag}
                                </button>
                            ))}
                        </div>
                    )}
                    <p className="text-xs text-ink-faint">{t('extensions.checkoutHint')}</p>
                </Dialog>
            )}
        </>
    );
};

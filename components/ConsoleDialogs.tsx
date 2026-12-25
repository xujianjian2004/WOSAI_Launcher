import React from 'react';
import { Download, FileArchive, Loader2, Trash2, X } from 'lucide-react';
import { useTranslation } from '../i18n';

interface ConsoleDialogsProps {
    showExport: boolean;
    showClearConfirm: boolean;
    exporting: boolean;
    bundling: boolean;
    logCount: number;
    onCloseExport: () => void;
    onCloseClear: () => void;
    onExport: () => void;
    onBundle: () => void;
    onConfirmClear: () => void;
}

/** Export (raw text / diagnostic bundle) and clear-console confirmation dialogs. */
export const ConsoleDialogs: React.FC<ConsoleDialogsProps> = ({
    showExport,
    showClearConfirm,
    exporting,
    bundling,
    logCount,
    onCloseExport,
    onCloseClear,
    onExport,
    onBundle,
    onConfirmClear
}) => {
    const { t } = useTranslation();
    return (
        <>
            {/* Export confirmation dialog */}
            {showExport && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-backdrop-in"
                    onClick={onCloseExport}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label={t('console.exportTitle')}
                        className="w-[460px] rounded-xl border border-line bg-surface-card shadow-2xl animate-modal-in"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="flex items-center justify-between px-5 py-3 border-b border-line">
                            <div className="flex items-center gap-2 text-ink-bright font-semibold">
                                <Download size={16} className="text-blue-500" />
                                {t('console.exportTitle')}
                            </div>
                            <button
                                onClick={onCloseExport}
                                className="text-ink-faint hover:text-ink-soft transition-colors"
                                title={t('common.cancel')}
                                data-tip-placement="top"
                                aria-label={t('common.cancel')}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <div className="px-5 py-4 space-y-3 text-sm">
                            <p className="text-ink-soft">{t('console.exportDesc', { count: logCount })}</p>
                            {/* Two outputs from one entry point: the raw text, or a full report. */}
                            <div className="space-y-2">
                                <div className="rounded-lg border border-line bg-surface-inset px-3.5 py-2.5">
                                    <div className="text-[13px] font-medium text-ink">
                                        {t('console.bundleZipTitle')}
                                    </div>
                                    <div className="mt-0.5 text-xs text-ink-muted leading-relaxed">
                                        {t('console.bundleZipDesc')}
                                    </div>
                                </div>
                            </div>
                            <p className="text-ink-faint text-xs leading-relaxed">
                                {t('console.exportPathHint')}
                            </p>
                        </div>

                        <div className="flex items-center gap-2 px-5 py-3 border-t border-line">
                            <button
                                onClick={onCloseExport}
                                disabled={exporting || bundling}
                                className="ui-btn-ghost px-3 py-1.5"
                            >
                                {t('common.cancel')}
                            </button>
                            <div className="flex-1" />
                            <button
                                onClick={onExport}
                                disabled={exporting || bundling}
                                className="ui-btn-secondary px-4 py-1.5"
                            >
                                {exporting ? t('console.exporting') : t('console.exportConfirm')}
                            </button>
                            <button
                                onClick={onBundle}
                                disabled={exporting || bundling}
                                autoFocus
                                className="ui-btn-primary px-4 py-1.5"
                            >
                                {bundling ? (
                                    <Loader2 size={13} className="animate-spin" />
                                ) : (
                                    <FileArchive size={13} />
                                )}
                                {bundling ? t('console.bundling') : t('console.bundleConfirm')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Clear confirmation dialog */}
            {showClearConfirm && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-backdrop-in"
                    onClick={onCloseClear}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label={t('console.clearTitle')}
                        className="w-[400px] rounded-xl border border-line bg-surface-card shadow-2xl animate-modal-in"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="flex items-center justify-between px-5 py-3 border-b border-line">
                            <div className="flex items-center gap-2 text-ink-bright font-semibold">
                                <Trash2 size={16} className="text-red-400" />
                                {t('console.clearTitle')}
                            </div>
                            <button
                                onClick={onCloseClear}
                                className="text-ink-faint hover:text-ink-soft transition-colors"
                                aria-label={t('common.cancel')}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <div className="px-5 py-4 space-y-2 text-sm">
                            <p className="text-ink-soft">{t('console.clearDesc', { count: logCount })}</p>
                            <p className="text-ink-faint text-xs">{t('console.clearUndoHint')}</p>
                        </div>

                        <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">
                            <button onClick={onCloseClear} className="ui-btn-secondary px-4 py-1.5">
                                {t('common.cancel')}
                            </button>
                            <button onClick={onConfirmClear} autoFocus className="ui-btn-danger px-4 py-1.5">
                                {t('console.clearConfirm')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
};

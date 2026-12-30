import React from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import { useTranslation } from '../i18n';
import { useEscapeKey } from '../hooks/useEscapeKey';
import type { VersionInfo } from '../types';

interface VersionSwitchDialogProps {
    pendingSwitch: VersionInfo | null;
    comfyRunning?: boolean;
    onCancel: () => void;
    onConfirm: () => void;
}

/** Confirmation dialog before switching the active ComfyUI version. */
export const VersionSwitchDialog: React.FC<VersionSwitchDialogProps> = ({
    pendingSwitch,
    comfyRunning,
    onCancel,
    onConfirm
}) => {
    const { t } = useTranslation();
    useEscapeKey(Boolean(pendingSwitch), () => onCancel());
    return (
        <>
            {/* Switch confirmation */}
            {pendingSwitch && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-backdrop-in"
                    onClick={() => onCancel()}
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
                                onClick={() => onCancel()}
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
                            <button onClick={() => onCancel()} className="ui-btn-secondary px-4 py-1.5">
                                {t('common.cancel')}
                            </button>
                            <button onClick={onConfirm} autoFocus className="ui-btn-primary px-4 py-1.5">
                                {t('versions.switchConfirm')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
};

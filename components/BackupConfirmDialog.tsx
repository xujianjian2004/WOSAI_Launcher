import React from 'react';
import { Archive, X } from 'lucide-react';
import { useTranslation } from '../i18n';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { BackupMode } from '../types';

interface BackupConfirmDialogProps {
    open: boolean;
    onCancel: () => void;
    onConfirm: () => void;
    mode: BackupMode;
    picked: string;
    safetyBackup: boolean;
}

/** Final confirmation before starting a backup / restore / migrate run. */
export const BackupConfirmDialog: React.FC<BackupConfirmDialogProps> = ({
    open,
    onCancel,
    onConfirm,
    mode,
    picked,
    safetyBackup
}) => {
    const { t } = useTranslation();
    useEscapeKey(open, () => onCancel());
    return (
        <>
            {open && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-label={t('backup.confirmTitle')}
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-backdrop-in"
                    onClick={() => onCancel()}
                >
                    <div
                        className="w-[480px] rounded-xl border border-line bg-surface-card shadow-2xl animate-modal-in"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="flex items-center justify-between border-b border-line px-5 py-3">
                            <div className="flex items-center gap-2 font-semibold text-ink-bright">
                                <Archive size={16} className="text-brand" />
                                {t('backup.confirmTitle')}
                            </div>
                            <button
                                onClick={() => onCancel()}
                                className="text-ink-faint hover:text-ink-soft"
                                aria-label={t('common.cancel')}
                            >
                                <X size={16} />
                            </button>
                        </div>
                        <div className="space-y-2 px-5 py-4 text-sm">
                            <p className="text-ink-soft">
                                {t(
                                    `backup.confirm${mode === 'backup' ? 'Backup' : mode === 'restore' ? 'Restore' : 'Migrate'}`
                                )}
                            </p>
                            <p className="break-all tabular-nums text-[11px] text-ink-faint">{picked}</p>
                            {mode === 'restore' && safetyBackup && (
                                <p className="text-[11px] text-ink-muted">{t('backup.confirmSafety')}</p>
                            )}
                        </div>
                        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
                            <button onClick={() => onCancel()} className="ui-btn-secondary px-4 py-1.5">
                                {t('common.cancel')}
                            </button>
                            <button onClick={onConfirm} className="ui-btn-primary px-4 py-1.5" autoFocus>
                                {t('backup.confirmStart')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
};

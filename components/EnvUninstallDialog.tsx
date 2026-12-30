import React from 'react';
import { Trash2, X } from 'lucide-react';
import { useTranslation } from '../i18n';
import { useEscapeKey } from '../hooks/useEscapeKey';

/** Confirmation modal before uninstalling a Python package from the env. */
export const EnvUninstallDialog: React.FC<{
    name: string;
    onCancel: () => void;
    onConfirm: () => void;
}> = ({ name, onCancel, onConfirm }) => {
    const { t } = useTranslation();
    useEscapeKey(true, onCancel);
    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label={t('environment.uninstallTitle')}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-backdrop-in"
            onClick={onCancel}
        >
            <div
                className="w-[440px] rounded-xl border border-line bg-surface-card shadow-2xl animate-modal-in"
                onClick={(event) => event.stopPropagation()}
            >
                <div className="flex items-center justify-between border-b border-line px-5 py-3">
                    <div className="flex items-center gap-2 font-semibold text-ink-bright">
                        <Trash2 size={16} className="text-statusDanger" />
                        {t('environment.uninstallTitle')}
                    </div>
                    <button
                        onClick={onCancel}
                        className="text-ink-faint hover:text-ink-soft"
                        aria-label={t('common.cancel')}
                    >
                        <X size={16} />
                    </button>
                </div>
                <div className="space-y-2 px-5 py-4 text-sm">
                    <p className="text-ink-soft">{t('environment.uninstallDesc', { name })}</p>
                    <p className="text-xs text-ink-faint">{t('environment.uninstallWarn')}</p>
                </div>
                <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
                    <button onClick={onCancel} className="ui-btn-secondary px-4 py-1.5">
                        {t('common.cancel')}
                    </button>
                    <button onClick={onConfirm} className="ui-btn-danger px-4 py-1.5" autoFocus>
                        {t('environment.confirmUninstall')}
                    </button>
                </div>
            </div>
        </div>
    );
};

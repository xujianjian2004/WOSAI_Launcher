import React from 'react';
import { AlertTriangle, ArrowUpCircle, Loader2 } from 'lucide-react';
import { useTranslation } from '../i18n';
import { resolveError } from '../services/errorText';

interface ExtensionListStatesProps {
    loading: boolean;
    error: { code: string; message?: string } | null;
    nodeCount: number;
    filteredCount: number;
    pinnedCount: number;
    query: string;
    onClearQuery: () => void;
    onRefresh: () => void;
}

/** Loading, error, empty and pinned-update banners above the extension rows. */
export const ExtensionListStates: React.FC<ExtensionListStatesProps> = ({
    loading,
    error,
    nodeCount,
    filteredCount,
    pinnedCount,
    query,
    onClearQuery,
    onRefresh
}) => {
    const { t } = useTranslation();
    return (
        <>
            {loading && nodeCount === 0 && (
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

            {!error && !(loading && nodeCount === 0) && filteredCount === 0 && (
                <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center text-sm text-ink-faint">
                    <span>{nodeCount ? t('extensions.noMatch') : t('extensions.emptyInstalled')}</span>
                    {nodeCount > 0 && query && (
                        <button onClick={onClearQuery} className="ui-btn-secondary px-3 py-1.5">
                            {t('common.clearSearch')}
                        </button>
                    )}
                </div>
            )}

            {pinnedCount > 0 && (
                <div className="flex items-center gap-1.5 border-b border-line/60 bg-statusWarningSoft px-3 py-1.5 text-[11px] font-semibold text-statusWarning">
                    <ArrowUpCircle size={11} />
                    {t('extensions.groupUpdates', { count: pinnedCount })}
                </div>
            )}
        </>
    );
};

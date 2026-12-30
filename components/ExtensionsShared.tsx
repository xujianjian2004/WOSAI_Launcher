import React from 'react';
import { X } from 'lucide-react';
import { useTranslation } from '../i18n';
import { useEscapeKey } from '../hooks/useEscapeKey';

export type Notify = (text: string, tone?: 'info' | 'error' | 'success') => void;

// One column definition shared by the header and every row, so the two can
// never drift apart (a plain <table> with fixed widths does drift).
// The installed-extension table lets the user drag its column borders, so each
// width is stored in px. The last column stays flexible so the table always
// fills the panel instead of leaving a gap on the right.
export const COLUMN_WIDTHS_KEY = 'extensions.columnWidths.v3';
export const COLUMN_DEFAULTS = [54, 200, 220, 90, 140, 150];
export const COLUMN_MIN = [44, 160, 80, 50, 110, 140];
export const COLUMN_MAX = 640;
export const COLUMN_LABELS = [
    'extensions.colEnabled',
    'extensions.colName',
    'extensions.colRepo',
    'extensions.colVersion',
    'extensions.colDate',
    'extensions.colActions'
];

export function readColumnWidths(): number[] {
    try {
        const saved = JSON.parse(localStorage.getItem(COLUMN_WIDTHS_KEY) || '[]');
        if (Array.isArray(saved) && saved.length === COLUMN_DEFAULTS.length) {
            return saved.map((value, index) =>
                typeof value === 'number' && Number.isFinite(value)
                    ? Math.min(COLUMN_MAX, Math.max(COLUMN_MIN[index], value))
                    : COLUMN_DEFAULTS[index]
            );
        }
    } catch (_error) {
        // A corrupt or unavailable store simply falls back to the defaults.
    }
    return COLUMN_DEFAULTS.slice();
}

export function repoFolderName(url: string): string {
    const base = (url || '').split(/[\\/]/).pop() || '';
    return base.replace(/\.git$/i, '').toLowerCase();
}

/** Modal shell shared by every extension dialog. */
export const Dialog: React.FC<{
    title: string;
    icon: React.ReactNode;
    onClose: () => void;
    children: React.ReactNode;
    footer: React.ReactNode;
}> = ({ title, icon, onClose, children, footer }) => {
    const { t } = useTranslation();
    useEscapeKey(true, onClose);
    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-backdrop-in"
            onClick={onClose}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-label={title}
                className="w-[480px] rounded-xl border border-line bg-surface-card shadow-2xl animate-modal-in"
                onClick={(event) => event.stopPropagation()}
            >
                <div className="flex items-center justify-between px-5 py-3 border-b border-line">
                    <div className="flex items-center gap-2 text-ink-bright font-semibold">
                        {icon}
                        {title}
                    </div>
                    <button
                        onClick={onClose}
                        className="text-ink-faint hover:text-ink-soft transition-colors"
                        aria-label={t('common.close')}
                    >
                        <X size={16} />
                    </button>
                </div>
                <div className="px-5 py-4 space-y-2 text-sm">{children}</div>
                <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">{footer}</div>
            </div>
        </div>
    );
};

import React from 'react';
import { useTranslation } from '../i18n';
import { COLUMN_LABELS } from './ExtensionsShared';

interface ExtensionColumnHeaderProps {
    gridColumns: string;
    onDrag: (index: number, event: React.MouseEvent) => void;
    onReset: (index: number) => void;
}

export const ExtensionColumnHeader: React.FC<ExtensionColumnHeaderProps> = ({
    gridColumns,
    onDrag,
    onReset
}) => {
    const { t } = useTranslation();
    return (
        <>
            <div
                className="sticky top-0 z-20 grid items-center gap-3 bg-surface-page px-3 py-2.5 text-[12px] font-bold text-ink-muted border-b border-line"
                style={{ gridTemplateColumns: gridColumns }}
            >
                {COLUMN_LABELS.map((label, index) => (
                    <div
                        key={label}
                        className={`relative min-w-0 ${index === 0 ? 'pl-1' : ''} ${index === COLUMN_LABELS.length - 1 ? 'text-right pr-1' : ''}`}
                    >
                        <span className="block truncate">{t(label)}</span>
                        {index < COLUMN_LABELS.length - 1 && (
                            <span
                                role="separator"
                                aria-orientation="vertical"
                                aria-label={t('extensions.resizeColumn')}
                                onMouseDown={(event) => onDrag(index, event)}
                                onDoubleClick={() => onReset(index)}
                                className="absolute -right-[7px] top-0 z-10 h-full w-[7px] cursor-col-resize transition-colors duration-120 hover:bg-brand/60"
                            />
                        )}
                    </div>
                ))}
            </div>
        </>
    );
};

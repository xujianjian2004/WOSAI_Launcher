import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
    COLUMN_DEFAULTS,
    COLUMN_MAX,
    COLUMN_MIN,
    COLUMN_WIDTHS_KEY,
    readColumnWidths
} from '../components/ExtensionsShared';

/** User-controlled extension table column widths with drag-to-resize. */
export function useColumnResize() {
    const [colWidths, setColWidths] = useState<number[]>(readColumnWidths);
    const dragRef = useRef<{ target: number; sign: number; startX: number; startWidth: number } | null>(null);
    // The name column absorbs the leftover width; the other columns use the
    // dragged width as a preferred maximum and may shrink down to COLUMN_MIN
    // on narrow windows so the action column is never pushed out of view.
    const gridColumns = useMemo(
        () =>
            colWidths
                .map((width, index) => {
                    if (index === 1) return `minmax(${COLUMN_MIN[1]}px, 1fr)`;
                    if (index === 0) return `${width}px`;
                    return `minmax(${Math.min(COLUMN_MIN[index], width)}px, ${width}px)`;
                })
                .join(' '),
        [colWidths]
    );

    useEffect(() => {
        try {
            localStorage.setItem(COLUMN_WIDTHS_KEY, JSON.stringify(colWidths));
        } catch (_error) {
            // Storage may be unavailable; the widths then only live for this run.
        }
    }, [colWidths]);

    const startColumnDrag = (index: number, event: React.MouseEvent) => {
        event.preventDefault();
        // The name column is flexible, so dragging its right border resizes the
        // next column in the opposite direction: the border still tracks the
        // pointer one-to-one.
        const target = index === 1 ? 2 : index;
        dragRef.current = {
            target,
            sign: index === 1 ? -1 : 1,
            startX: event.clientX,
            startWidth: colWidths[target]
        };
        document.body.style.cursor = 'col-resize';
    };

    useEffect(() => {
        const onMove = (event: MouseEvent) => {
            const drag = dragRef.current;
            if (!drag) return;
            const width = Math.min(
                COLUMN_MAX,
                Math.max(COLUMN_MIN[drag.target], drag.startWidth + drag.sign * (event.clientX - drag.startX))
            );
            setColWidths((prev) =>
                prev[drag.target] === width
                    ? prev
                    : prev.map((value, index) => (index === drag.target ? width : value))
            );
        };
        const onUp = () => {
            if (!dragRef.current) return;
            dragRef.current = null;
            document.body.style.cursor = '';
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        return () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            document.body.style.cursor = '';
        };
    }, []);

    const resetColumn = (index: number) => {
        const target = index === 1 ? 2 : index;
        setColWidths((prev) => prev.map((width, i) => (i === target ? COLUMN_DEFAULTS[target] : width)));
    };

    return { gridColumns, startColumnDrag, resetColumn };
}

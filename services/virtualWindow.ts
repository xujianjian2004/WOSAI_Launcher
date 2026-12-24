/**
 * Minimal variable-height windowing math for the log console.
 *
 * Rows wrap (break-all), so heights are not uniform: we keep a measured-height
 * cache per row id and an estimate for rows never rendered. The window is the
 * index range covering the viewport plus overscan; everything outside becomes
 * top/bottom spacer pixels. Pure function -> unit-testable without DOM.
 */

export interface WindowSlice {
    start: number;
    /** exclusive */
    end: number;
    padTop: number;
    padBottom: number;
}

export function computeWindow(
    count: number,
    scrollTop: number,
    viewport: number,
    heightAt: (index: number) => number,
    overscan = 10
): WindowSlice {
    if (count <= 0 || viewport <= 0) return { start: 0, end: 0, padTop: 0, padBottom: 0 };

    const heightOf = (i: number) => Math.max(1, heightAt(i) || 0);
    const bottom = scrollTop + viewport;

    let y = 0;
    let start = -1;
    let end = count;

    for (let i = 0; i < count; i++) {
        const h = heightOf(i);
        if (start === -1 && y + h > scrollTop) {
            start = Math.max(0, i - overscan);
        }
        if (start !== -1 && y >= bottom) {
            end = Math.min(count, i + overscan);
            break;
        }
        y += h;
    }
    if (start === -1) start = Math.max(0, count - 1);

    let padTop = 0;
    for (let i = 0; i < start; i++) padTop += heightOf(i);
    let padBottom = 0;
    for (let i = end; i < count; i++) padBottom += heightOf(i);

    return { start, end, padTop, padBottom };
}

/**
 * Estimate a wrapped monospace row height before it is ever rendered.
 * lineHeight px per wrapped line + vertical padding.
 */
export function estimateRowHeight(
    textLength: number,
    lineHeight = 21,
    padding = 8,
    charsPerLine = 110
): number {
    const lines = 1 + Math.floor(textLength / charsPerLine);
    return lines * lineHeight + padding;
}

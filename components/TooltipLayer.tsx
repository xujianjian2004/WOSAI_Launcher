import React, { useEffect, useRef, useState } from 'react';

/**
 * One tooltip for the whole window.
 *
 * Every `title` in the launcher is replaced by this bubble: the native tooltip
 * waits about a second before appearing, which makes a dense table feel dead.
 * Rather than changing every call site, the layer watches pointer movement,
 * takes the `title` off whatever it lands on (so the native bubble never shows)
 * and paints its own after a short delay.
 */
type TipBody = {
    text: string;
    left: number;
    top: number;
    above: boolean;
    /** true = anchor horizontally centered (data-tip-placement, needs a
        post-measure clamp because the bubble width is unknown at anchor time). */
    center?: boolean;
};
type Tip = TipBody | null;

const DELAY_MS = 80;
const OFFSET = 7;
const EDGE = 8;
/** How long the bubble re-anchors after it appears: enough for a layout
    transition underneath the pointer (the palette strip unfolds ~240ms) to
    finish, so the bubble never stays glued to a mid-animation rect. */
const FOLLOW_MS = 360;

/** Anchor a bubble to an element; shared by the delayed open and the follow-up. */
const place = (element: HTMLElement, text: string): TipBody => {
    const rect = element.getBoundingClientRect();
    // Opt-in centred placements (row action icons, the hero palette strip):
    // "top" prefers above but drops below near the viewport top; "bottom"
    // always sits below, horizontally centred on the element.
    const placement = element.getAttribute('data-tip-placement');
    if (placement === 'top' || placement === 'bottom') {
        const fitsAbove = placement === 'top' && rect.top > OFFSET + 44;
        return {
            text,
            center: true,
            above: fitsAbove,
            left: rect.left + rect.width / 2,
            top: fitsAbove ? rect.top - OFFSET : rect.bottom + OFFSET
        };
    }
    // The bubble is clamped with its measured width after paint. Clamping here
    // against MAX_WIDTH would reserve 320px even for a short label, shoving
    // tooltips on near-edge buttons (start/stop, row actions) far to the left.
    const left = rect.left;
    const above = rect.bottom + OFFSET + 40 > window.innerHeight && rect.top > 48;
    return { text, left, top: above ? rect.top - OFFSET : rect.bottom + OFFSET, above };
};

export const TooltipLayer: React.FC = () => {
    const [tip, setTip] = useState<Tip>(null);
    const bubbleRef = useRef<HTMLDivElement | null>(null);
    const timer = useRef<number | null>(null);
    const active = useRef<HTMLElement | null>(null);
    const saved = useRef<string | null>(null);

    useEffect(() => {
        const clearTimer = () => {
            if (timer.current !== null) {
                window.clearTimeout(timer.current);
                timer.current = null;
            }
        };

        const restore = () => {
            const element = active.current;
            if (element && saved.current !== null) element.setAttribute('title', saved.current);
            active.current = null;
            saved.current = null;
        };

        const hide = () => {
            clearTimer();
            restore();
            setTip(null);
        };

        const onOver = (event: MouseEvent) => {
            const target = event.target as HTMLElement | null;
            const element = target?.closest?.('[title]') as HTMLElement | null;
            if (!element || element === active.current) return;
            const text = element.getAttribute('title') || '';
            if (!text.trim()) return;
            hide();
            // Drop the native tooltip now; the bubble replaces it in a moment.
            element.removeAttribute('title');
            active.current = element;
            saved.current = text;
            timer.current = window.setTimeout(() => {
                timer.current = null;
                if (!element.isConnected) return;
                setTip(place(element, text));
            }, DELAY_MS);
        };

        const onOut = (event: MouseEvent) => {
            const element = active.current;
            if (!element) return;
            const next = event.relatedTarget as Node | null;
            if (next && element.contains(next)) return;
            hide();
        };

        document.addEventListener('mouseover', onOver, true);
        document.addEventListener('mouseout', onOut, true);
        document.addEventListener('mousedown', hide, true);
        document.addEventListener('keydown', hide, true);
        window.addEventListener('scroll', hide, true);
        window.addEventListener('blur', hide);
        return () => {
            document.removeEventListener('mouseover', onOver, true);
            document.removeEventListener('mouseout', onOut, true);
            document.removeEventListener('mousedown', hide, true);
            document.removeEventListener('keydown', hide, true);
            window.removeEventListener('scroll', hide, true);
            window.removeEventListener('blur', hide);
            clearTimer();
            restore();
        };
    }, []);

    const shown = tip !== null;

    // Keep the visible bubble glued to its anchor while the layout settles.
    // Only one short window per appearance, and only when the rect really moved.
    useEffect(() => {
        if (!shown) return;
        const element = active.current;
        if (!element) return;
        const started = performance.now();
        let raf = 0;
        let lastKey = '';
        const follow = () => {
            const text = saved.current;
            if (!element.isConnected || !text) return;
            const next = place(element, text);
            const key = `${next.left}|${next.top}|${next.above}|${next.center ?? false}|${next.text}`;
            if (key !== lastKey) {
                lastKey = key;
                setTip(next);
            }
            if (performance.now() - started < FOLLOW_MS) raf = window.requestAnimationFrame(follow);
        };
        raf = window.requestAnimationFrame(follow);
        return () => window.cancelAnimationFrame(raf);
    }, [shown]);

    if (!tip) return null;

    // Clamp against the bubble's real painted width so right-edge anchors never
    // jump, whether the bubble is centered on its anchor or left-aligned.
    const clampBubble = (el: HTMLDivElement | null) => {
        bubbleRef.current = el;
        if (!el) return;
        const width = el.offsetWidth;
        const viewport = document.documentElement.clientWidth;
        let left = tip.left;
        if (tip.center) {
            const half = width / 2;
            left = Math.max(EDGE + half, Math.min(viewport - EDGE - half, tip.left));
        } else {
            left = Math.max(EDGE, Math.min(viewport - EDGE - width, tip.left));
        }
        if (left !== tip.left) el.style.left = `${left}px`;
        else if (el.style.left && el.style.left !== `${tip.left}px`) el.style.left = `${tip.left}px`;
    };

    return (
        <div
            ref={clampBubble}
            role="tooltip"
            className="glass-panel pointer-events-none fixed z-[80] w-max max-w-[320px] whitespace-pre-line break-words rounded-md border border-line-strong px-2 py-1 text-[11px] leading-4 text-ink animate-fade-in"
            style={{
                left: tip.left,
                top: tip.top,
                transform: tip.center
                    ? tip.above
                        ? 'translate(-50%, -100%)'
                        : 'translate(-50%, 0)'
                    : tip.above
                      ? 'translateY(-100%)'
                      : undefined
            }}
        >
            {tip.text}
        </div>
    );
};

export default TooltipLayer;

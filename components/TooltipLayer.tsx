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
type Tip = {
    text: string;
    left: number;
    top: number;
    above: boolean;
} | null;

const DELAY_MS = 80;
const OFFSET = 7;
const EDGE = 8;
const MAX_WIDTH = 320;

export const TooltipLayer: React.FC = () => {
    const [tip, setTip] = useState<Tip>(null);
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
                const rect = element.getBoundingClientRect();
                // Clamp against the widest the bubble can get, so it never
                // hangs off the right edge whatever the text length turns out.
                const left = Math.max(EDGE, Math.min(rect.left, document.documentElement.clientWidth - MAX_WIDTH - EDGE));
                const above = rect.bottom + OFFSET + 40 > window.innerHeight && rect.top > 48;
                setTip({ text, left, top: above ? rect.top - OFFSET : rect.bottom + OFFSET, above });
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

    if (!tip) return null;

    return (
        <div
            role="tooltip"
            className="pointer-events-none fixed z-[80] max-w-[320px] whitespace-pre-line break-words rounded-md border border-line-strong bg-surface-card/90 backdrop-blur-md px-2 py-1 text-[11px] leading-4 text-ink shadow-lg animate-fade-in"
            style={{
                left: tip.left,
                top: tip.top,
                transform: tip.above ? 'translateY(-100%)' : undefined
            }}
        >
            {tip.text}
        </div>
    );
};

export default TooltipLayer;
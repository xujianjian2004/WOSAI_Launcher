import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from '../i18n';
import { useTheme } from '../ThemeContext';
import { THEME_SWATCHES, ThemeSwatch } from '../services/themeSwatches';

const WALK_KEYS: Record<string, number> = {
    ArrowRight: 1,
    ArrowLeft: -1,
    ArrowDown: THEME_SWATCHES.length,
    ArrowUp: -THEME_SWATCHES.length
};

/** The 18px colour disc itself; the ring marks the committed palette. */
const dotStyle = (swatch: ThemeSwatch, active: boolean) => ({
    background: swatch.swatch,
    // 暮色黑's slate swatch is near-black: a stronger rim keeps the disc
    // readable against the dark glass pill instead of melting into it.
    border: '1px solid var(--border-strong)',
    boxShadow: active
        ? `0 0 0 2px var(--surface-card), 0 0 0 3.5px rgb(${swatch.ring})`
        : '0 1px 2px rgba(0, 0, 0, 0.28)'
});

/**
 * Six-dot palette strip for the Dashboard hero.
 *
 * Parked by default as a single trigger pill showing the committed palette.
 * Clicking it unfolds the strip to the LEFT (the pill is anchored to the hero's
 * right edge, so growing it moves the left edge outward); each dot commits a
 * palette on one click, matching the Appearance page's rule. Tooltips are
 * centred below the dots so they never hang off the hero's right edge.
 */
export const ThemeQuickSwitch: React.FC<{ className?: string }> = ({ className = '' }) => {
    const { t } = useTranslation();
    const { themeId, setThemeId } = useTheme();
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement | null>(null);
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const dotRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const activeIndex = Math.max(
        0,
        THEME_SWATCHES.findIndex((swatch) => swatch.id === themeId)
    );
    const current = THEME_SWATCHES[activeIndex];

    const activate = (id: ThemeSwatch['id'], el: HTMLElement) => {
        const box = el.getBoundingClientRect();
        setThemeId(id, { x: box.left + box.width / 2, y: box.top + box.height / 2 });
    };

    const walkKeys = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
        const step = WALK_KEYS[event.key];
        if (!step) return;
        const next = index + step;
        if (next >= 0 && next < THEME_SWATCHES.length) {
            event.preventDefault();
            dotRefs.current[next]?.focus({ preventScroll: true });
        }
    };

    const focusActiveDot = () => {
        window.setTimeout(() => dotRefs.current[activeIndex]?.focus({ preventScroll: true }), 0);
    };

    // Dismiss on an outside press or Escape; focus returns to the trigger.
    useEffect(() => {
        if (!open) return;
        const onDown = (event: PointerEvent) => {
            if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
        };
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            setOpen(false);
            // The trigger only regains its width once open is false, so give the
            // re-render a tick before handing focus back to it.
            window.setTimeout(() => triggerRef.current?.focus({ preventScroll: true }), 0);
        };
        document.addEventListener('pointerdown', onDown, true);
        document.addEventListener('keydown', onKey, true);
        return () => {
            document.removeEventListener('pointerdown', onDown, true);
            document.removeEventListener('keydown', onKey, true);
        };
    }, [open]);

    return (
        <div
            ref={rootRef}
            data-open={open}
            className={`theme-quick-root inline-flex items-center rounded-full p-1 ${className}`}
            // Tab out of the whole pill parks the strip again.
            onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
            }}
        >
            <div
                className="theme-quick-strip"
                data-open={open}
                role="group"
                aria-label={t('appearance.themes')}
            >
                {THEME_SWATCHES.map((swatch, index) => {
                    const label = t(`themes.${swatch.labelKey}`);
                    const active = themeId === swatch.id;
                    return (
                        <span
                            key={swatch.id}
                            className="theme-quick-dot"
                            style={
                                {
                                    '--dot-delay': `${(THEME_SWATCHES.length - 1 - index) * 18}ms`
                                } as React.CSSProperties
                            }
                        >
                            <button
                                ref={(el) => {
                                    dotRefs.current[index] = el;
                                }}
                                type="button"
                                tabIndex={open ? 0 : -1}
                                onClick={(event) => activate(swatch.id, event.currentTarget)}
                                onKeyDown={(event) => walkKeys(event, index)}
                                aria-pressed={active}
                                aria-label={label}
                                title={label}
                                data-tip-placement="bottom"
                                className="group flex h-7 w-7 items-center justify-center rounded-full"
                            >
                                <span
                                    className="block h-[18px] w-[18px] rounded-full transition-transform duration-150 ease-out group-hover:scale-110"
                                    style={dotStyle(swatch, active)}
                                />
                            </button>
                        </span>
                    );
                })}
            </div>

            {/* Trigger pill: folds away while open. Left in the row it reads as
                one more colour swatch ("is that a palette button?"), and every
                palette is already on show. */}
            <button
                ref={triggerRef}
                type="button"
                aria-expanded={open}
                aria-label={t('appearance.themes')}
                title={t('appearance.themes')}
                data-tip-placement="bottom"
                tabIndex={open ? -1 : 0}
                onClick={() => {
                    // The trigger is only clickable while parked; opening hands
                    // focus to the committed dot so it never sits on a hidden button.
                    setOpen(true);
                    focusActiveDot();
                }}
                onKeyDown={(event) => {
                    if (event.key === 'ArrowLeft' && !open) {
                        event.preventDefault();
                        setOpen(true);
                        focusActiveDot();
                    }
                }}
                className="theme-quick-trigger flex h-7 shrink-0 items-center justify-center rounded-full text-ink-soft hover:text-ink-bright"
            >
                <span
                    className="block h-[18px] w-[18px] shrink-0 rounded-full"
                    style={dotStyle(current, false)}
                />
            </button>
        </div>
    );
};

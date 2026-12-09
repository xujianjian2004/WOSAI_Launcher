import React from 'react';
import { Check, Monitor } from 'lucide-react';
import { useTranslation } from '../i18n';
import { useTheme } from '../ThemeContext';
import { THEMES, ThemeId, bannerFor, workspaceTokens } from '../services/theme';

/**
 * Each thumbnail mirrors what the pick actually does: the theme paints the
 * title bar and the rail, the workspace underneath stays on the light canvas.
 * The colours are a pure function of the palette, so they are computed once -
 * a theme switch re-renders this page synchronously, inside the reveal.
 */
const THUMBNAILS = THEMES.map(theme => {
    const tokens = workspaceTokens(theme);
    return {
        id: theme.id,
        labelKey: theme.labelKey,
        brand: theme.anchors.brand,
        rail: `rgb(${tokens['--gray-850']})`,
        canvas: `rgb(${tokens['--gray-900']})`,
        card: `rgb(${tokens['--gray-800']})`,
        border: `rgb(${tokens['--gray-700']})`,
        muted: `rgb(${tokens['--gray-600']})`
    };
});

/**
 * Appearance gets its own destination instead of hiding inside Settings: the
 * whole page is the palette, so picking a colour is one click. Each card is a
 * miniature of the real chrome 閳?rail, page, card, one brand control 閳?painted
 * with that theme's own tokens, so the preview cannot drift from the result.
 */
export const AppearancePage: React.FC = () => {
    const { t } = useTranslation();
    const { themeId, preference, setThemeId, setPreference } = useTheme();

    return (
        <div className="flex h-full flex-col overflow-y-auto scrollbar-default px-6 pt-4 pb-3">
            <div className="mb-4 flex shrink-0 items-baseline gap-3">
                <h1 className="ui-page-title">{t('appearance.title')}</h1>
                <span className="text-xs text-ink-faint">{t('appearance.subtitle')}</span>
            </div>

            <section className="shrink-0">
                <h2 className="ui-section-title">{t('appearance.themes')}</h2>
                <div className="ui-panel">
                    {/* Follow the OS: dark desktops get 暮色黑, light ones get
                        凝霜白, and the palette moves with the setting. */}
                    <button
                        type="button"
                        onClick={(event) => {
                            const box = event.currentTarget.getBoundingClientRect();
                            setPreference('system', {
                                x: box.left + box.width / 2,
                                y: box.top + box.height / 2,
                            });
                        }}
                        aria-pressed={preference === 'system'}
                        className={`flex w-full items-center gap-3 border-b border-line px-5 py-3 text-left transition-colors duration-150 ${preference === 'system' ? 'bg-brandSoft' : 'hover:bg-surface-card/60'}`}
                    >
                        <Monitor size={16} className="shrink-0 text-ink-muted" />
                        <span className="flex min-w-0 flex-col">
                            <span className={`text-[13px] ${preference === 'system' ? 'text-ink-bright' : 'text-ink-soft'}`}>
                                {t('appearance.system')}
                            </span>
                            <span className="truncate text-[11px] text-ink-faint">{t('appearance.systemHint')}</span>
                        </span>
                        {preference === 'system' && <Check size={14} className="ml-auto shrink-0 text-brand" />}
                    </button>
                    <div className="grid grid-cols-3 gap-3 px-5 py-4 md:grid-cols-6">
                        {THUMBNAILS.map(theme => {
                            const active = preference === theme.id;
                            const label = t(`themes.${theme.labelKey}`);
                            return (
                                <button
                                    key={theme.id}
                                    onClick={(event) => {
                                        // The new palette grows out of the card that was
                                        // clicked, so the reveal starts where the eye is.
                                        const box = event.currentTarget.getBoundingClientRect();
                                        setThemeId(theme.id as ThemeId, {
                                            x: box.left + box.width / 2,
                                            y: box.top + box.height / 2,
                                        });
                                    }}
                                    aria-pressed={active}
                                    title={label}
                                    className={`group overflow-hidden rounded-xl border text-left transition-[border-color,background-color] duration-150 ${active ? 'border-brand bg-brandSoft' : 'border-line hover:border-line-strong'}`}
                                >
                                    <span className="relative block h-[88px] w-full overflow-hidden" style={{ background: theme.canvas }}>
                                        <span className="absolute left-0 top-0 h-[9px] w-full" style={{ background: theme.rail }} />
                                        <span className="absolute bottom-0 left-0 top-[9px] w-[14px]" style={{ background: theme.rail }} />
                                        <span
                                            className="absolute left-[22px] top-[19px] h-[42px] w-[calc(100%-34px)] rounded-md"
                                            style={{ background: theme.card, border: `1px solid ${theme.border}` }}
                                        />
                                        <span
                                            className="absolute left-[28px] top-[27px] h-[9px] w-[42%] rounded-sm"
                                            style={{ background: theme.brand, opacity: 0.9 }}
                                        />
                                        <span
                                            className="absolute left-[28px] top-[42px] h-[5px] w-[58%] rounded-sm"
                                            style={{ background: theme.muted }}
                                        />
                                        <span
                                            className="absolute bottom-[11px] left-[22px] h-[11px] w-[46%] rounded"
                                            style={{ background: theme.brand }}
                                        />
                                    </span>
                                    <span className="flex items-center justify-between gap-2 px-3 py-2">
                                        <span className={`min-w-0 truncate text-[13px] ${active ? 'text-ink-bright' : 'text-ink-soft'}`}>
                                            {label}
                                        </span>
                                        {active && <Check size={14} className="shrink-0 text-brand" />}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            </section>

            {/* The banner belongs to the theme, so show the one that ships with
                the current pick. The frame keeps the artwork's own 2010x720
                ratio, so the whole scene stays visible instead of being cropped
                into a strip. */}
            <section className="mt-4 shrink-0">
                <div className="ui-panel overflow-hidden">
                    <div className="relative aspect-[2010/720] w-full overflow-hidden">
                        <img
                            src={bannerFor(themeId)}
                            alt=""
                            className="absolute inset-0 h-full w-full object-cover"
                        />
                        <div className="absolute left-8 top-1/2 -translate-y-1/2">
                            <div className="hero-eyebrow text-[11px] font-medium">ComfyUI</div>
                            <div className="hero-title mt-1 text-2xl font-bold tracking-tight">
                                {t('app.title')}
                            </div>
                        </div>
                        <div className="hero-note absolute bottom-4 right-6 text-[11px]">
                            {t('appearance.bannerNote')}
                        </div>
                    </div>
                </div>
            </section>
        </div>
    );
};
import React from 'react';
import { Check, Monitor } from 'lucide-react';
import { useTranslation } from '../i18n';
import { useTheme } from '../ThemeContext';
import { THEMES, ThemeId, bannerFor, workspaceTokens } from '../services/theme';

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
                <span className="text-xs text-gray-500">{t('appearance.subtitle')}</span>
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
                        className={`flex w-full items-center gap-3 border-b border-gray-700 px-5 py-3 text-left transition-colors duration-150 ${preference === 'system' ? 'bg-brandSoft' : 'hover:bg-gray-800/60'}`}
                    >
                        <Monitor size={16} className="shrink-0 text-gray-400" />
                        <span className="flex min-w-0 flex-col">
                            <span className={`text-[13px] ${preference === 'system' ? 'text-gray-100' : 'text-gray-300'}`}>
                                {t('appearance.system')}
                            </span>
                            <span className="truncate text-[11px] text-gray-500">{t('appearance.systemHint')}</span>
                        </span>
                        {preference === 'system' && <Check size={14} className="ml-auto shrink-0 text-brand" />}
                    </button>
                    <div className="grid grid-cols-3 gap-3 px-5 py-4 md:grid-cols-6">
                        {THEMES.map(theme => {
                            // The thumbnail mirrors what the pick actually does:
                            // the theme paints the title bar and the rail, the
                            // workspace underneath stays on the light canvas.
                            const tokens = workspaceTokens(theme);
                            const brand = theme.anchors.brand;
                            const rail = `rgb(${tokens['--gray-850']})`;
                            const canvas = `rgb(${tokens['--gray-900']})`;
                            const card = `rgb(${tokens['--gray-800']})`;
                            const border = `rgb(${tokens['--gray-700']})`;
                            const muted = `rgb(${tokens['--gray-600']})`;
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
                                    className={`group overflow-hidden rounded-xl border text-left transition-[border-color,background-color] duration-150 ${active ? 'border-brand bg-brandSoft' : 'border-gray-700 hover:border-gray-600'}`}
                                >
                                    <span className="relative block h-[88px] w-full overflow-hidden" style={{ background: canvas }}>
                                        <span className="absolute left-0 top-0 h-[9px] w-full" style={{ background: rail }} />
                                        <span className="absolute bottom-0 left-0 top-[9px] w-[14px]" style={{ background: rail }} />
                                        <span
                                            className="absolute left-[22px] top-[19px] h-[42px] w-[calc(100%-34px)] rounded-md"
                                            style={{ background: card, border: `1px solid ${border}` }}
                                        />
                                        <span
                                            className="absolute left-[28px] top-[27px] h-[9px] w-[42%] rounded-sm"
                                            style={{ background: brand, opacity: 0.9 }}
                                        />
                                        <span
                                            className="absolute left-[28px] top-[42px] h-[5px] w-[58%] rounded-sm"
                                            style={{ background: muted }}
                                        />
                                        <span
                                            className="absolute bottom-[11px] left-[22px] h-[11px] w-[46%] rounded"
                                            style={{ background: brand }}
                                        />
                                    </span>
                                    <span className="flex items-center justify-between gap-2 px-3 py-2">
                                        <span className={`min-w-0 truncate text-[13px] ${active ? 'text-gray-100' : 'text-gray-300'}`}>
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

            <footer className="mt-auto shrink-0 pt-3 text-[11px] text-gray-500">
                {t('appearance.copyright')}
            </footer>
        </div>
    );
};
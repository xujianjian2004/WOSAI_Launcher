import React from 'react';
import { Check, RotateCcw } from 'lucide-react';
import { useTranslation } from '../i18n';
import { useTheme } from '../ThemeContext';
import { THEMES, ThemeId, bannerFor } from '../services/theme';

/**
 * Appearance gets its own destination instead of hiding inside Settings: the
 * whole page is the palette, so picking a colour is one click rather than
 * scrolling a long form. Each card is a miniature of the real chrome painted
 * with that theme's tokens plus a slice of its home banner, so the preview
 * cannot drift from what the theme actually looks like.
 */
export const AppearancePage: React.FC = () => {
    const { t } = useTranslation();
    const { themeId, setThemeId, resetTheme, base } = useTheme();
    const lightHero = base === 'light';

    return (
        <div className="h-full overflow-y-auto scrollbar-default px-6 pt-4 pb-6">
            <div className="mb-4 flex items-baseline gap-3">
                <h1 className="ui-page-title">{t('appearance.title')}</h1>
                <span className="text-xs text-gray-500">{t('appearance.subtitle')}</span>
            </div>

            <section>
                <h2 className="ui-section-title">{t('appearance.themes')}</h2>
                <div className="ui-panel">
                    <div className="grid grid-cols-2 gap-3 px-5 py-4 md:grid-cols-3 lg:grid-cols-5">
                        {THEMES.map(theme => {
                            const { page, card, border, brand, muted } = theme.anchors;
                            const active = themeId === theme.id;
                            const label = t(`themes.${theme.labelKey}`);
                            return (
                                <button
                                    key={theme.id}
                                    onClick={() => setThemeId(theme.id as ThemeId)}
                                    aria-pressed={active}
                                    title={label}
                                    className={`group overflow-hidden rounded-xl border text-left transition-[border-color,background-color] duration-150 ${active ? 'border-brand bg-brandSoft' : 'border-gray-700 hover:border-gray-600'}`}
                                >
                                    <span className="relative block h-24 w-full overflow-hidden" style={{ background: page }}>
                                        <img
                                            src={bannerFor(theme.id)}
                                            alt=""
                                            className="absolute inset-x-0 top-0 h-10 w-full object-cover"
                                            style={{ objectPosition: '50% 75%' }}
                                        />
                                        <span
                                            className="absolute left-0 top-0 h-full w-4"
                                            style={{ background: card, borderRight: `1px solid ${border}` }}
                                        />
                                        <span
                                            className="absolute left-7 top-11 h-7 w-[calc(100%-2.25rem)] rounded-md"
                                            style={{ background: card, border: `1px solid ${border}` }}
                                        />
                                        <span
                                            className="absolute bottom-2.5 left-7 h-2 w-10 rounded-full"
                                            style={{ background: brand }}
                                        />
                                        <span
                                            className="absolute bottom-2.5 left-[4.5rem] h-2 w-6 rounded-full"
                                            style={{ background: muted, opacity: 0.45 }}
                                        />
                                    </span>
                                    <span className="flex items-center justify-between gap-2 px-3 py-2">
                                        <span className="min-w-0">
                                            <span className={`block truncate text-[13px] ${active ? 'text-gray-100' : 'text-gray-300'}`}>
                                                {label}
                                            </span>
                                            <span className="block text-[11px] text-gray-500">
                                                {t(theme.base === 'dark' ? 'appearance.dark' : 'appearance.light')}
                                            </span>
                                        </span>
                                        {active && <Check size={14} className="shrink-0 text-brand" />}
                                    </span>
                                </button>
                            );
                        })}
                    </div>

                    <div className="ui-row">
                        <div className="ui-row-label">
                            <div className="ui-row-title">{t('appearance.reset')}</div>
                            <div className="ui-row-desc">{t('appearance.resetDesc')}</div>
                        </div>
                        <div className="ui-row-control">
                            <button onClick={resetTheme} className="ui-btn-secondary px-3 py-1.5">
                                <RotateCcw size={13} />
                                {t('appearance.resetAction')}
                            </button>
                        </div>
                    </div>
                </div>
                <p className="mt-3 text-xs text-gray-500">{t('appearance.hint')}</p>
            </section>

            {/* The banner is part of the theme, so show the one that belongs to
                the current pick rather than describing it in prose. */}
            <section className="mt-5">
                <h2 className="ui-section-title">{t('appearance.bannerTitle')}</h2>
                <div className="ui-panel overflow-hidden">
                    <div className="relative h-[168px] w-full overflow-hidden">
                        <img
                            src={bannerFor(themeId)}
                            alt=""
                            className="absolute inset-0 h-full w-full object-cover"
                            style={{ objectPosition: '50% 75%' }}
                        />
                        <div
                            className={`absolute inset-0 bg-gradient-to-r ${lightHero
                                ? 'from-white/95 via-white/80 to-white/40'
                                : 'from-black/75 via-black/35 to-transparent'}`}
                        />
                        <div className="absolute left-8 top-1/2 -translate-y-1/2">
                            <div className={`text-[11px] font-medium ${lightHero ? 'text-gray-500' : 'text-white/70'}`}>ComfyUI</div>
                            <div className={`mt-1 text-2xl font-bold tracking-tight ${lightHero ? 'text-gray-900' : 'text-white'}`}>
                                {t('app.title')}
                            </div>
                        </div>
                        <div className={`absolute bottom-4 right-6 text-[11px] ${lightHero ? 'text-gray-500' : 'text-white/60'}`}>
                            {t('appearance.bannerNote')}
                        </div>
                    </div>
                </div>
            </section>
        </div>
    );
};
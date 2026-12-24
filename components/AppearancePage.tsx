import React, { useEffect, useRef, useState } from 'react';
import { Check, CircleAlert, Cpu, Gauge, Shield } from 'lucide-react';
import { useTranslation } from '../i18n';
import { useTheme } from '../ThemeContext';
import { bannerFor, themeById, workspaceTokens } from '../services/theme';
import { THEME_SWATCHES } from '../services/themeSwatches';
import { RenderGuardInfo, RenderGuardState, RenderMode } from '../types';
import { BannerCropDialog } from './BannerCropDialog';
import { useBannerEditor } from '../hooks/useBannerEditor';

export const AppearancePage: React.FC = () => {
    const { t } = useTranslation();
    const { themeId, preference, setThemeId, customBanner } = useTheme();
    const { cropSource, bannerNote, pickBanner, applyCrop, clearBanner, cancelCrop } = useBannerEditor({ t });

    // Render guard state (crash recovery): read the live mode + prior reason.
    const [guard, setGuard] = useState<RenderGuardInfo | null>(null);
    const [guardState, setGuardState] = useState<RenderGuardState | null>(null);
    useEffect(() => {
        if (!window.electronAPI?.getRenderGuard) return;
        window.electronAPI
            .getRenderGuard()
            .then((res) => {
                if (res?.ok) {
                    setGuard(res.current);
                    setGuardState(res.state);
                }
            })
            .catch(() => {
                /* demo mode */
            });
    }, []);

    const modes: Array<{ id: RenderMode; icon: typeof Cpu; descKey: string }> = [
        { id: 'auto', icon: Cpu, descKey: 'appearance.renderAutoHint' },
        { id: 'compat', icon: Gauge, descKey: 'appearance.renderCompatHint' },
        { id: 'safe', icon: Shield, descKey: 'appearance.renderSafeHint' }
    ];

    const chooseMode = (mode: RenderMode) => {
        window.electronAPI?.setRenderGuardMode?.(mode).then(() => {
            window.electronAPI?.getRenderGuard?.().then((res) => {
                if (res?.ok) {
                    setGuard(res.current);
                    setGuardState(res.state);
                }
            });
        });
    };

    const needsRestart = guard && guardState && guard.mode !== guardState.mode;

    // ── palette picker ───────────────────────────────────────────────────────
    // One click applies: the chosen palette commits immediately with the
    // nebula reveal blooming from the card. No preview step, no hover repaint.
    const activeTheme = themeById(themeId);
    const activeTokens = workspaceTokens(activeTheme);

    // Banners ship as bitmaps; a palette without its webp yet should still read
    // as an intentional surface, so fade the image out on error and let the
    // theme's own gradient show through underneath it.
    const bannerFallback = `linear-gradient(120deg, rgb(${activeTokens['--gray-800']}) 0%, rgb(${activeTokens['--gray-850']}) 100%)`;

    // One row of palettes, each card an accent-forward tile: a tall brand
    // swatch over the name — the colour IS the theme, the mini-window mockups
    // read as noise next to it. Every tile sits on the CURRENT theme's card
    // surface: six tiles each wearing their own tinted paper used to stack
    // near-identical greys and read as smudges. The swatch alone carries the
    // palette identity, so the row stays crisp in any theme.
    const tiles = THEME_SWATCHES.map((swatch) => ({
        ...swatch,
        key: swatch.id,
        label: t(`themes.${swatch.labelKey}`)
    }));

    const tileRefs = useRef<Array<HTMLButtonElement | null>>([]);

    const originOf = (el: HTMLElement) => {
        const box = el.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    };

    // A single click commits the palette (the context no-ops on the already
    // applied one, so re-clicking the active card never re-animates).
    const activate = (tile: (typeof tiles)[number], el: HTMLElement) => {
        setThemeId(tile.id, originOf(el));
    };

    // Arrow keys walk the single row; Enter/Space fire the button, which takes
    // the same one-click apply path as the mouse.
    const walkKeys = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
        let next = -1;
        if (event.key === 'ArrowRight') next = index + 1;
        else if (event.key === 'ArrowLeft') next = index - 1;
        else if (event.key === 'ArrowDown') next = index + tiles.length;
        else if (event.key === 'ArrowUp') next = index - tiles.length;
        if (next >= 0 && next < tiles.length) {
            event.preventDefault();
            tileRefs.current[next]?.focus();
        }
    };

    return (
        <div className="flex h-full flex-col overflow-y-auto scrollbar-default px-8 pt-4 pb-3">
            {/* The preview mirrors the dashboard hero exactly: the custom banner
                override wins over the theme artwork, otherwise the one that
                ships with the current pick. Same box (32px page padding,
                --banner-height, object-cover crop), so both pages render the
                identical cropped frame in the identical spot. */}
            <section className="shrink-0">
                <div
                    className="theme-banner relative w-full overflow-hidden"
                    style={{ background: bannerFallback }}
                >
                    <img
                        key={customBanner ? 'custom' : themeId}
                        src={customBanner || bannerFor(themeId)}
                        alt=""
                        className="absolute inset-0 h-full w-full object-cover transition-opacity duration-150"
                        style={{ objectPosition: '50% 86%' }}
                        onError={(event) => {
                            (event.currentTarget as HTMLImageElement).style.opacity = '0';
                        }}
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
            </section>

            <section className="mt-4 shrink-0">
                <h2 className="ui-section-title">{t('appearance.themes')}</h2>
                <div className="mt-3 grid grid-cols-6 gap-3" role="group" aria-label={t('appearance.themes')}>
                    {tiles.map((tile, index) => {
                        const active = preference === tile.id;
                        return (
                            <button
                                key={tile.key}
                                ref={(el) => {
                                    tileRefs.current[index] = el;
                                }}
                                onClick={(event) => activate(tile, event.currentTarget)}
                                onKeyDown={(event) => walkKeys(event, index)}
                                aria-pressed={active}
                                title={tile.label}
                                className={`flex flex-col rounded-xl border bg-surface-card p-2 text-center transition-[transform,box-shadow,border-color] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-md active:translate-y-0 ${active ? '' : 'border-line'}`}
                                style={
                                    active
                                        ? {
                                              borderColor: `rgb(${tile.chip})`,
                                              boxShadow: `0 0 0 1.5px rgb(${tile.chip})`
                                          }
                                        : undefined
                                }
                            >
                                <span
                                    className="relative block h-14 w-full rounded-lg"
                                    style={{
                                        background: tile.swatch,
                                        border: '1px solid var(--border-subtle)'
                                    }}
                                >
                                    {active && (
                                        <span
                                            className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full"
                                            style={{
                                                background: `rgb(${tile.chip})`,
                                                color: `rgb(${tile.chipInk})`,
                                                boxShadow: '0 0 0 2px var(--surface-card)'
                                            }}
                                        >
                                            <Check size={10} strokeWidth={3} />
                                        </span>
                                    )}
                                </span>
                                <span
                                    className={`mt-1.5 min-w-0 truncate text-xs ${active ? 'font-semibold text-ink' : 'font-medium text-ink-soft'}`}
                                >
                                    {tile.label}
                                </span>
                            </button>
                        );
                    })}
                </div>
            </section>

            {/* Custom hero banner override, one slim row under the picker. */}
            <section className="mt-4 shrink-0">
                <h2 className="ui-section-title">{t('appearance.customBanner')}</h2>
                <div className="ui-panel px-5 py-3 flex items-center gap-3">
                    <div className="min-w-0 flex-1 text-xs text-ink-muted">
                        {bannerNote ? (
                            <span
                                className={`inline-flex items-center gap-1.5 font-medium animate-fade-in ${bannerNote.tone === 'ok' ? 'text-statusSuccess' : 'text-statusWarning'}`}
                            >
                                {bannerNote.tone === 'ok' ? (
                                    <Check
                                        size={14}
                                        strokeWidth={2.5}
                                        className="shrink-0"
                                        aria-hidden="true"
                                    />
                                ) : (
                                    <CircleAlert
                                        size={14}
                                        strokeWidth={2.5}
                                        className="shrink-0"
                                        aria-hidden="true"
                                    />
                                )}
                                {bannerNote.text}
                            </span>
                        ) : customBanner ? (
                            <span className="font-medium text-statusSuccess">
                                {t('appearance.customBannerOn')}
                            </span>
                        ) : (
                            t('appearance.customBannerHint')
                        )}
                    </div>
                    <button
                        type="button"
                        onClick={() => void pickBanner()}
                        className="ui-btn-secondary px-3 py-1.5 shrink-0"
                    >
                        {t('appearance.customBannerPick')}
                    </button>
                    {customBanner && (
                        <button
                            type="button"
                            onClick={() => void clearBanner()}
                            className="ui-btn-ghost px-3 py-1.5 shrink-0"
                        >
                            {t('appearance.customBannerClear')}
                        </button>
                    )}
                </div>
            </section>

            {/* Render guard: the launcher recovers itself from GPU/driver crashes.
                Escalating auto→compat→safe is automatic; the user can also pin a
                mode here, and a restart applies a GPU-mode change. */}
            <section className="mt-4 shrink-0">
                <h2 className="ui-section-title">{t('appearance.renderGuard')}</h2>
                <div className="ui-panel">
                    <div className="px-5 py-3 text-xs text-ink-muted">{t('appearance.renderGuardHint')}</div>
                    {guard?.escalated && (
                        <div className="mx-5 mb-3 rounded-lg border border-amber-600/40 bg-amber-600/10 px-3 py-2 text-xs text-amber-400">
                            {t('appearance.renderEscalated', {
                                from: guard.escalatedFrom || 'auto',
                                to: guard.mode
                            })}
                        </div>
                    )}
                    <div className="grid grid-cols-3 gap-3 px-5 pb-4">
                        {modes.map((mode) => {
                            const Icon = mode.icon;
                            const active = guard?.mode === mode.id;
                            return (
                                <button
                                    key={mode.id}
                                    onClick={() => chooseMode(mode.id)}
                                    aria-pressed={active}
                                    className={`flex flex-col gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors duration-150 ${active ? 'border-brand bg-brandSoft' : 'border-line hover:bg-surface-card/60'}`}
                                >
                                    <span className="flex items-center gap-2 text-[13px] font-medium text-ink">
                                        <Icon
                                            size={14}
                                            className={active ? 'text-brand' : 'text-ink-muted'}
                                        />
                                        {t(`appearance.renderMode.${mode.id}`)}
                                        {active && <Check size={13} className="ml-auto text-brand" />}
                                    </span>
                                    <span className="text-[11px] text-ink-faint">{t(mode.descKey)}</span>
                                </button>
                            );
                        })}
                    </div>
                    {needsRestart && (
                        <div className="flex items-center gap-2 border-t border-line px-5 py-3">
                            <span className="text-xs text-ink-muted">
                                {t('appearance.renderRestartHint')}
                            </span>
                            <button
                                onClick={() => window.electronAPI?.relaunchForRenderGuard?.()}
                                className="ui-btn-primary ml-auto px-3 py-1.5"
                            >
                                {t('appearance.renderRestart')}
                            </button>
                        </div>
                    )}
                </div>
            </section>

            {cropSource && (
                <BannerCropDialog
                    source={cropSource}
                    onCancel={cancelCrop}
                    onApply={(dataUrl) => {
                        void applyCrop(dataUrl);
                    }}
                />
            )}
        </div>
    );
};

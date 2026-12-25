import React, { useEffect, useRef, useState } from 'react';
import { Check, CircleAlert, CircleOff, Cpu, Droplets, Gauge, Layers, Shield, Sparkles } from 'lucide-react';
import { useTranslation } from '../i18n';
import { useTheme } from '../ThemeContext';
import { bannerFor, themeById, workspaceTokens } from '../services/theme';
import { useWindowMaterial } from '../services/windowMaterial';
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

    // ── window material picker ───────────────────────────────────────────────
    // One truth comes from main (choice × OS gates), the CSS layer follows it.
    // 'auto' (never surfaced as a button) reads as liquid so the preselect
    // matches what the window is already doing.
    const { info: materialInfo, choose: chooseMaterial, setStrength } = useWindowMaterial();
    // Drag stays local (no IPC storm, no window.json write per pixel); a short
    // debounce commits the value, and main's answer becomes the committed state.
    const [strengthDraft, setStrengthDraft] = useState<number | null>(null);
    const strengthTimer = useRef(0);
    const pendingStrength = useRef<number | null>(null);
    const shownStrength = strengthDraft ?? materialInfo?.strength ?? 30;
    const pushStrength = (value: number) => {
        setStrengthDraft(value);
        pendingStrength.current = value;
        window.clearTimeout(strengthTimer.current);
        strengthTimer.current = window.setTimeout(() => {
            const next = pendingStrength.current;
            pendingStrength.current = null;
            setStrengthDraft(null);
            if (next !== null) void setStrength(next);
        }, 160);
    };
    // Leaving the page within the debounce window must still commit the drag,
    // otherwise the last opacity change is silently lost.
    useEffect(
        () => () => {
            window.clearTimeout(strengthTimer.current);
            const next = pendingStrength.current;
            pendingStrength.current = null;
            if (next !== null) void setStrength(next);
        },
        [setStrength]
    );
    const materialChoices: Array<{
        id: 'liquid' | 'mica' | 'acrylic' | 'none';
        icon: typeof Layers;
        descKey: string;
    }> = [
        { id: 'liquid', icon: Sparkles, descKey: 'appearance.materialLiquidHint' },
        { id: 'mica', icon: Layers, descKey: 'appearance.materialMicaHint' },
        { id: 'acrylic', icon: Droplets, descKey: 'appearance.materialAcrylicHint' },
        { id: 'none', icon: CircleOff, descKey: 'appearance.materialNoneHint' }
    ];
    const materialSelected =
        !materialInfo || materialInfo.requested === 'auto' ? 'liquid' : materialInfo.requested;
    // Gates that make every choice inert: no OS support / system transparency off.
    const materialBlockedReason =
        materialInfo && ['not-windows', 'old-windows', 'transparency-off'].includes(materialInfo.reason)
            ? materialInfo.reason
            : null;

    // ── palette picker ───────────────────────────────────────────────────────
    // One click applies: the chosen palette commits immediately with the
    // nebula reveal blooming from the card. No preview step, no hover repaint.
    const activeTheme = themeById(themeId);
    const activeTokens = workspaceTokens(activeTheme);

    // Material swatches stay inside one hue family: mixing neutral grays with
    // the brand ramp produced muddy brown midpoints on warm palettes. Each
    // preview now layers translucent brand tones and a soft sheen over the card.
    const brand = (step: number, alpha?: number) =>
        alpha == null
            ? `rgb(${activeTokens[`--blue-${step}`]})`
            : `rgb(${activeTokens[`--blue-${step}`]} / ${alpha})`;
    const materialPreviews: Record<(typeof materialChoices)[number]['id'], string> = {
        liquid: `radial-gradient(130% 140% at 18% 8%, rgb(255 255 255 / 0.38) 0%, transparent 46%), linear-gradient(135deg, ${brand(500)} 0%, ${brand(600)} 52%, ${brand(700)} 100%)`,
        mica: `linear-gradient(135deg, ${brand(500, 0.42)} 0%, ${brand(600, 0.64)} 55%, ${brand(700, 0.84)} 100%)`,
        acrylic: `linear-gradient(120deg, rgb(255 255 255 / 0.3) 0%, transparent 38%), linear-gradient(135deg, ${brand(600, 0.8)} 0%, ${brand(700, 0.96)} 100%)`,
        none: `linear-gradient(135deg, rgb(${activeTokens['--gray-850']}) 0%, rgb(${activeTokens['--gray-800']}) 100%)`
    };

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
        <div className="flex h-full flex-col gap-3 overflow-y-auto scrollbar-default px-8 pt-3 pb-6">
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

            <section className="flex grow flex-col">
                <h2 className="ui-section-title shrink-0">{t('appearance.themes')}</h2>
                <div
                    className="mt-1.5 grid flex-1 grid-cols-6 gap-2.5"
                    role="group"
                    aria-label={t('appearance.themes')}
                >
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
                                className={`flex flex-col rounded-xl border bg-surface-card p-1.5 text-center transition-[transform,box-shadow,border-color] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-md active:translate-y-0 ${active ? '' : 'border-line'}`}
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
                                    className="relative block min-h-10 w-full flex-1 rounded-lg"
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
                                    className={`mt-1 min-w-0 truncate text-[11px] ${active ? 'font-semibold text-ink' : 'font-medium text-ink-soft'}`}
                                >
                                    {tile.label}
                                </span>
                            </button>
                        );
                    })}
                </div>
            </section>

            {/* Custom hero banner override, one slim row under the picker. */}
            <section className="shrink-0">
                <h2 className="ui-section-title">{t('appearance.customBanner')}</h2>
                <div className="ui-panel px-5 py-2 flex items-center gap-3">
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

            {/* Native window material (Win11): the title bar and rail can let the
                system backdrop (mica / acrylic) show through. Main decides; this
                picker only asks, and gates that fail show why it stays solid. */}
            <section className="flex grow flex-col">
                {/* One-screen budget: the hint rides the title row, not a panel line. */}
                <div className="flex shrink-0 items-baseline gap-3">
                    <h2 className="ui-section-title shrink-0">{t('appearance.material')}</h2>
                    <span className="min-w-0 truncate text-[11px] text-ink-faint">
                        {t('appearance.materialHint')}
                    </span>
                </div>
                {materialBlockedReason === 'transparency-off' && (
                    <div className="mt-1.5 rounded-lg border border-amber-600/40 bg-amber-600/10 px-3 py-2 text-xs text-amber-400">
                        {t('appearance.materialTransparencyOff')}
                    </div>
                )}
                {materialBlockedReason && materialBlockedReason !== 'transparency-off' && (
                    <div className="mt-1.5 rounded-lg border border-line bg-surface-card/60 px-3 py-2 text-xs text-ink-muted">
                        {t('appearance.materialUnsupported')}
                    </div>
                )}
                {materialInfo?.reason === 'render-safe' && (
                    <div className="mt-1.5 rounded-lg border border-line bg-surface-card/60 px-3 py-2 text-xs text-ink-muted">
                        {t('appearance.materialRenderSafe')}
                    </div>
                )}
                <div
                    className="mt-1.5 grid flex-1 grid-cols-4 gap-2.5"
                    role="group"
                    aria-label={t('appearance.material')}
                >
                    {materialChoices.map((choice) => {
                        const Icon = choice.icon;
                        const active = materialSelected === choice.id;
                        const disabled = Boolean(materialBlockedReason);
                        return (
                            <button
                                key={choice.id}
                                type="button"
                                onClick={() => void chooseMaterial(choice.id)}
                                aria-pressed={active}
                                disabled={disabled}
                                className={`flex flex-col rounded-xl border bg-surface-card p-1.5 text-center transition-[transform,box-shadow,border-color] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-md active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:translate-y-0 disabled:hover:shadow-none ${active ? '' : 'border-line'}`}
                                style={
                                    active
                                        ? {
                                              borderColor: 'var(--brand)',
                                              boxShadow: '0 0 0 1.5px var(--brand)'
                                          }
                                        : undefined
                                }
                            >
                                <span
                                    className="relative flex min-h-10 w-full flex-1 items-center justify-center overflow-hidden rounded-lg"
                                    style={{
                                        background: materialPreviews[choice.id],
                                        border: '1px solid var(--border-subtle)',
                                        boxShadow: 'inset 0 1px 0 rgb(255 255 255 / 0.3)'
                                    }}
                                >
                                    <Icon
                                        size={16}
                                        className="text-white drop-shadow-sm"
                                        aria-hidden="true"
                                    />
                                    {active && (
                                        <span
                                            className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full"
                                            style={{
                                                background: 'var(--brand)',
                                                color: 'var(--on-brand, #FBF7F2)',
                                                boxShadow: '0 0 0 2px var(--surface-card)'
                                            }}
                                        >
                                            <Check size={10} strokeWidth={3} />
                                        </span>
                                    )}
                                </span>
                                <span
                                    className={`mt-1 min-w-0 truncate text-[11px] ${active ? 'font-semibold text-ink' : 'font-medium text-ink-soft'}`}
                                >
                                    {t(`appearance.materialModes.${choice.id}`)}
                                </span>
                                <span
                                    className={`mt-0.5 w-full truncate text-[10px] leading-4 ${active ? 'text-ink-muted' : 'text-ink-faint'}`}
                                >
                                    {t(choice.descKey)}
                                </span>
                            </button>
                        );
                    })}
                </div>
                {/* Opacity of the chrome veil over the live backdrop — the
                    single knob that decides how loud the glass reads. */}
                <div className="mt-2 flex shrink-0 items-center gap-3 rounded-xl border border-line bg-surface-card px-4 py-2">
                    <span className="shrink-0 text-[11px] text-ink-faint">
                        {t('appearance.materialOpacity')}
                    </span>
                    <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={shownStrength}
                        disabled={Boolean(materialBlockedReason)}
                        onChange={(event) => pushStrength(Number(event.target.value))}
                        className="h-1 flex-1 accent-brand"
                        aria-label={t('appearance.materialOpacity')}
                    />
                    <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-ink-muted">
                        {shownStrength}%
                    </span>
                </div>
            </section>

            {/* Render guard: the launcher recovers itself from GPU/driver crashes.
                Escalating auto→compat→safe is automatic; the user can also pin a
                mode here, and a restart applies a GPU-mode change. */}
            <section className="flex grow flex-col">
                <div className="flex shrink-0 items-baseline gap-3">
                    <h2 className="ui-section-title shrink-0">{t('appearance.renderGuard')}</h2>
                    <span className="min-w-0 truncate text-[11px] text-ink-faint">
                        {t('appearance.renderGuardHint')}
                    </span>
                </div>
                <div className="ui-panel flex grow flex-col">
                    {guard?.escalated && (
                        <div
                            className={`mx-5 mt-3 mb-3 rounded-lg border px-3 py-2 text-xs ${
                                guard.escalatedFrom === guard.mode
                                    ? 'border-line bg-surface-card/60 text-ink-muted'
                                    : 'border-amber-600/40 bg-amber-600/10 text-amber-400'
                            }`}
                        >
                            {guard.escalatedFrom === guard.mode
                                ? t('appearance.renderRestored', { mode: guard.mode })
                                : t('appearance.renderEscalated', {
                                      from: guard.escalatedFrom || 'auto',
                                      to: guard.mode
                                  })}
                        </div>
                    )}
                    <div className="grid flex-1 grid-cols-3 gap-3 px-5 pt-2.5 pb-2.5">
                        {modes.map((mode) => {
                            const Icon = mode.icon;
                            const active = guard?.mode === mode.id;
                            return (
                                <button
                                    key={mode.id}
                                    onClick={() => chooseMode(mode.id)}
                                    aria-pressed={active}
                                    className={`flex flex-col justify-center gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors duration-150 ${active ? 'border-brand bg-brandSoft' : 'border-line hover:bg-surface-card/60'}`}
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
                        <div className="flex shrink-0 items-center gap-2 border-t border-line px-5 py-3">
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

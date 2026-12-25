import React from 'react';
import { Check, Cpu, Gauge, Shield } from 'lucide-react';
import { useTranslation } from '../i18n';
import { RenderGuardInfo, RenderMode } from '../types';

const MODES: Array<{ id: RenderMode; icon: typeof Cpu; descKey: string }> = [
    { id: 'auto', icon: Cpu, descKey: 'appearance.renderAutoHint' },
    { id: 'compat', icon: Gauge, descKey: 'appearance.renderCompatHint' },
    { id: 'safe', icon: Shield, descKey: 'appearance.renderSafeHint' }
];

interface RenderGuardSectionProps {
    guard: RenderGuardInfo | null;
    needsRestart: boolean;
    onChooseMode: (mode: RenderMode) => void;
}

/** Render guard: the launcher recovers itself from GPU/driver crashes. */
export const RenderGuardSection: React.FC<RenderGuardSectionProps> = ({
    guard,
    needsRestart,
    onChooseMode
}) => {
    const { t } = useTranslation();
    return (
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
                    {MODES.map((mode) => {
                        const Icon = mode.icon;
                        const active = guard?.mode === mode.id;
                        return (
                            <button
                                key={mode.id}
                                onClick={() => onChooseMode(mode.id)}
                                aria-pressed={active}
                                className={`flex flex-col justify-center gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors duration-150 ${active ? 'border-brand bg-brandSoft' : 'border-line hover:bg-surface-card/60'}`}
                            >
                                <span className="flex items-center gap-2 text-[13px] font-medium text-ink">
                                    <Icon size={14} className={active ? 'text-brand' : 'text-ink-muted'} />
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
                        <span className="text-xs text-ink-muted">{t('appearance.renderRestartHint')}</span>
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
    );
};

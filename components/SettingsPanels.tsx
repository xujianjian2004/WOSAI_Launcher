import React, { useEffect, useState } from 'react';
import { RefreshCw, SlidersHorizontal, X } from 'lucide-react';
import { useTranslation } from '../i18n';
import { keyEventToAccelerator } from '../services/hotkeyInput';
import {
    LaunchPreset,
    EMPTY_PRESET,
    ENUM_GROUPS,
    FLAG_GROUPS,
    previewCommand
} from '../services/launchPreset';

/** Dynamic read of a structured launch-preset field by group key. */
const presetValue = (preset: LaunchPreset, key: string): unknown =>
    (preset as unknown as Record<string, unknown>)[key];

/**
 * Click to record, press a modifier combo, Esc cancels, × clears. The captured
 * string is a plain Electron accelerator; main re-validates on registration.
 */
export const HotkeyField: React.FC<{ label: string; value: string; onChange: (v: string) => void }> = ({
    label,
    value,
    onChange
}) => {
    const { t } = useTranslation();
    const [recording, setRecording] = useState(false);
    return (
        <div className="ui-row-control">
            <button
                type="button"
                aria-label={label}
                onClick={() => setRecording((r) => !r)}
                onKeyDown={
                    recording
                        ? (event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              if (event.key === 'Escape') {
                                  setRecording(false);
                                  return;
                              }
                              const combo = keyEventToAccelerator(event);
                              if (combo) {
                                  onChange(combo);
                                  setRecording(false);
                              }
                          }
                        : undefined
                }
                className={`ui-field flex-1 min-w-0 text-left font-mono text-xs ${recording ? 'border-brand bg-brandSoft' : ''}`}
            >
                {recording ? t('settings.hotkeyRecording') : value || t('settings.hotkeyUnset')}
            </button>
            {value && !recording && (
                <button
                    type="button"
                    aria-label={t('settings.hotkeyClear')}
                    title={t('settings.hotkeyClear')}
                    data-tip-placement="top"
                    onClick={() => onChange('')}
                    className="ui-icon-btn shrink-0"
                >
                    <X size={13} />
                </button>
            )}
        </div>
    );
};

/**
 * Structured launch preset panel (P1-4/5). Every click saves through the tab's
 * debounced auto-save and repaints the command preview; nothing takes effect
 * until the next ComfyUI start, so the header carries a restart badge.
 * Options whose pip package is missing from the P1-7 environment manifest get
 * a 未装 marker (still selectable — the pack may gain it later).
 */
export const LaunchPresetPanel: React.FC<{
    preset: LaunchPreset;
    customArgs: string;
    onChange: (next: LaunchPreset) => void;
}> = ({ preset, customArgs, onChange }) => {
    const { t } = useTranslation();
    const [pkgs, setPkgs] = useState<Record<string, string>>({});
    useEffect(() => {
        if (!window.electronAPI?.getHardwareStats) return;
        window.electronAPI
            .getHardwareStats()
            .then((stats) => setPkgs((stats?.runtime?.packages || {}) as Record<string, string>))
            .catch(() => {
                /* the marker is decoration; the panel works without it */
            });
    }, []);

    const set = (key: keyof LaunchPreset, value: string | boolean) => onChange({ ...preset, [key]: value });
    const touched = JSON.stringify(preset) !== JSON.stringify(EMPTY_PRESET);
    const preview = previewCommand(preset, customArgs);

    return (
        <div className="border-t border-line px-5 pb-4 pt-3">
            <div className="mb-1 flex items-center gap-2">
                <span className="ui-row-title">{t('settings.lpStructured')}</span>
                <span
                    className="inline-flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 text-[10.5px] text-ink-faint"
                    title={t('settings.lpRestartHint')}
                >
                    <RefreshCw size={10} />
                    {t('settings.lpRestartBadge')}
                </span>
                {touched && (
                    <button
                        type="button"
                        className="ml-auto text-[11px] text-ink-muted hover:text-ink"
                        onClick={() => onChange({ ...EMPTY_PRESET })}
                    >
                        {t('settings.lpReset')}
                    </button>
                )}
            </div>
            <div className="ui-row-desc mb-2">{t('settings.lpStructuredDesc')}</div>

            {ENUM_GROUPS.map((group) => (
                <div key={group.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                    <span className="w-20 shrink-0 text-xs text-ink-muted">{t(group.labelKey)}</span>
                    <div className="flex min-w-0 flex-wrap gap-1.5">
                        {group.options.map((option) => {
                            const selected = presetValue(preset, group.key) === option.v;
                            const missing =
                                option.pkg &&
                                !pkgs[option.pkg] &&
                                !Object.keys(pkgs).some((k) => k.split('|').includes(option.pkg!));
                            return (
                                <button
                                    key={option.v || 'auto'}
                                    type="button"
                                    title={missing ? t('settings.lpMissingTip') : undefined}
                                    data-tip-placement="top"
                                    onClick={() => set(group.key, option.v)}
                                    className={`whitespace-nowrap rounded-md border px-2 py-0.5 text-xs transition-colors duration-150 ${
                                        selected
                                            ? option.v === ''
                                                ? 'border-dashed border-brand/60 text-ink-muted'
                                                : 'border-brand bg-brandSoft text-ink'
                                            : option.v === ''
                                              ? 'border-dashed border-line text-ink-muted hover:border-line-strong hover:text-ink'
                                              : 'border-line text-ink-muted hover:border-line-strong hover:text-ink'
                                    }`}
                                >
                                    {t(option.labelKey)}
                                    {missing && (
                                        <span className="ml-1 text-[10px] text-statusWarning">
                                            {t('settings.lpMissing')}
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                </div>
            ))}

            <div className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 border-t border-line pt-2 min-[900px]:grid-cols-2">
                {FLAG_GROUPS.map((flag) => (
                    <div key={flag.key} className="flex items-center gap-2 py-1">
                        <span
                            className="w-24 shrink-0 truncate text-xs text-ink-muted"
                            title={flag.descKey ? t(flag.descKey) : undefined}
                        >
                            {t(flag.labelKey)}
                        </span>
                        <button
                            type="button"
                            role="switch"
                            aria-checked={!!presetValue(preset, flag.key)}
                            aria-label={t(flag.labelKey)}
                            onClick={() => set(flag.key, !presetValue(preset, flag.key))}
                            className="ui-toggle shrink-0"
                        />
                        {flag.descKey && (
                            <span className="min-w-0 truncate text-[11px] text-ink-faint">
                                {t(flag.descKey)}
                            </span>
                        )}
                    </div>
                ))}
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-2">
                <span className="w-20 shrink-0 text-xs text-ink-muted">{t('settings.lpEnv')}</span>
                <input
                    type="text"
                    value={preset.env}
                    onChange={(e) => set('env', e.target.value)}
                    placeholder={t('settings.lpEnvDesc')}
                    aria-label={t('settings.lpEnv')}
                    className="ui-field min-w-[220px] flex-1 font-mono text-xs"
                />
            </div>

            <div className="mt-2 rounded-lg bg-surface-inset px-3 py-2">
                <div className="mb-1 flex items-center gap-1.5 text-[11px] text-ink-faint">
                    <SlidersHorizontal size={11} />
                    {t('settings.lpPreviewTitle')}
                </div>
                <div className="break-all font-mono text-[11px] leading-5 text-ink-soft">{preview}</div>
            </div>
        </div>
    );
};

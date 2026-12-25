import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { AppSettings } from '../types';
import { useTranslation } from '../i18n';
import { PYPI_MIRRORS, DEFAULT_MIRROR, mirrorLabelKey } from '../services/mirrorSources';

/**
 * PyPI mirror picker with latency test: picking a source applies it directly
 * (the extra "选用" step only added a row that did not fit at short window heights).
 */
export const EnvMirrorPanel: React.FC<{
    settings: AppSettings;
    onSaveSettings: (settings: AppSettings) => void;
    onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
}> = ({ settings, onSaveSettings, onNotify }) => {
    const { t } = useTranslation();
    const [latency, setLatency] = useState<Record<string, number | null> | null>(null);
    const [testing, setTesting] = useState(false);
    const [mirror, setMirror] = useState(settings.pypiMirrorUrl || DEFAULT_MIRROR);

    useEffect(() => {
        setMirror(settings.pypiMirrorUrl || DEFAULT_MIRROR);
    }, [settings.pypiMirrorUrl]);

    const runMirrorTest = async () => {
        if (!window.electronAPI?.testMirrors) return;
        setTesting(true);
        try {
            const result = await window.electronAPI.testMirrors(PYPI_MIRRORS.map((source) => source.value));
            setLatency(result.latency || {});
            const reachable = Object.values(result.latency || {}).filter(
                (ms) => typeof ms === 'number'
            ).length;
            onNotify?.(t('environment.mirrorTested', { count: reachable }), reachable ? 'info' : 'error');
        } finally {
            setTesting(false);
        }
    };

    const chooseMirror = (value: string) => {
        setMirror(value);
        if (value === settings.pypiMirrorUrl && settings.usePypiMirror) return;
        onSaveSettings({ ...settings, usePypiMirror: true, pypiMirrorUrl: value });
        onNotify?.(t('environment.mirrorApplied', { mirror: t(mirrorLabelKey(value)) }), 'success');
    };

    const activeMirror = mirror === settings.pypiMirrorUrl && Boolean(settings.usePypiMirror);

    return (
        <div className="flex-1 border-t border-line/70 px-4 py-1.5 flex flex-col">
            <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-ink-bright">
                {t('environment.mirrorTitle')}
                {activeMirror && (
                    <span className="ml-auto flex items-center gap-1 text-[11px] font-normal text-ink-muted">
                        <CheckCircle2 size={12} className="text-statusSuccess" />
                        {t('environment.mirrorOn')}
                    </span>
                )}
            </div>
            {/* Picking a source applies it: the extra "选用" step only added a
                row that did not fit at short window heights. */}
            <div className="flex items-center gap-2">
                <select
                    value={mirror}
                    onChange={(event) => chooseMirror(event.target.value)}
                    className="ui-field h-9 min-w-0 flex-1"
                    aria-label={t('environment.mirrorTitle')}
                >
                    {PYPI_MIRRORS.map((source) => (
                        <option key={source.value} value={source.value}>
                            {t(source.labelKey)}
                        </option>
                    ))}
                </select>
                <button
                    onClick={runMirrorTest}
                    disabled={testing}
                    className="ui-btn-secondary h-9 shrink-0 px-3"
                >
                    {testing ? t('environment.testing') : t('environment.test')}
                </button>
            </div>

            <div className="mt-1.5 flex-1 min-h-0">
                {latency ? (
                    <div className="grid h-full grid-cols-2 auto-rows-fr gap-2">
                        {PYPI_MIRRORS.map((source) => {
                            const ms = latency[source.value];
                            const reachable = typeof ms === 'number';
                            const current =
                                source.value === settings.pypiMirrorUrl && Boolean(settings.usePypiMirror);
                            return (
                                <div
                                    key={source.value}
                                    className={`flex min-w-0 items-center gap-1.5 rounded-md border px-2 py-2 text-[11px] ${current ? 'border-brand/60 bg-brand/10' : 'border-line/70 bg-surface-card/50'}`}
                                >
                                    <span
                                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${reachable ? (ms < 150 ? 'bg-statusSuccess' : 'bg-statusWarning') : 'bg-statusDanger'}`}
                                    />
                                    <span
                                        className={`min-w-0 flex-1 truncate ${current ? 'text-ink' : 'text-ink-muted'}`}
                                        title={t(source.labelKey)}
                                    >
                                        {t(source.labelKey)}
                                    </span>
                                    <span
                                        className={`shrink-0 tabular-nums ${reachable ? 'text-ink-soft' : 'text-statusDanger'}`}
                                    >
                                        {reachable ? `${ms} ms` : t('environment.timeout')}
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <p className="text-[11px] text-ink-faint">{t('environment.testHint')}</p>
                )}
            </div>

            {!settings.usePypiMirror && (
                <p className="mt-1 flex items-start gap-1.5 text-[11px] text-statusWarning">
                    <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                    {t('environment.mirrorDisabled')}
                </p>
            )}
        </div>
    );
};

import React, { useCallback, useEffect, useState } from 'react';
import { GitBranch, Package, RotateCcw, ShieldCheck, X } from 'lucide-react';
import { useTranslation } from '../i18n';
import { AppSettings } from '../types';
import { errorMessage } from '../services/errorText';

/**
 * Safe upgrade panel (Astral-style env_upgrade_in_place / kernel_sync_source /
 * kernel_frontend_versions): three compact cards, one screen.
 *  - in-place kernel upgrade with automatic rollback (git commit + pip freeze)
 *  - source-package sync for installs without a .git (overwrite-only)
 *  - comfyui-frontend-package pinning with a rollback history
 */
export const UpgradePanel: React.FC<{
    settings: AppSettings;
    onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
}> = ({ settings, onNotify }) => {
    const { t } = useTranslation();
    const [ref, setRef] = useState('');
    const [upgrading, setUpgrading] = useState(false);
    const [lastResult, setLastResult] = useState<string | null>(null);
    const [syncing, setSyncing] = useState(false);
    const [feVersions, setFeVersions] = useState<string[]>([]);
    const [feHistory, setFeHistory] = useState<string[]>([]);
    const [feBusy, setFeBusy] = useState('');

    useEffect(() => {
        if (!window.electronAPI?.frontendHistory) return;
        window.electronAPI
            .frontendHistory()
            .then((res) => setFeHistory(res.history || []))
            .catch(() => {});
    }, []);

    const loadVersions = useCallback(async () => {
        try {
            const res = await window.electronAPI?.frontendVersions?.(settings);
            if (res?.ok) setFeVersions((res.versions || []).slice(0, 15));
            else onNotify?.(res?.message || t('upgrade.opFailed'), 'error');
        } catch (e: unknown) {
            onNotify?.(errorMessage(e) || t('upgrade.opFailed'), 'error');
        }
    }, [settings, onNotify, t]);

    const upgradeInPlace = async () => {
        const target = ref.trim();
        if (!target || upgrading) return;
        setUpgrading(true);
        setLastResult(null);
        try {
            const res = await window.electronAPI?.kernelUpgradeInPlace?.(settings, target);
            if (res?.ok) {
                setLastResult(t('upgrade.upgradeDone', { commit: (res.oldCommit || '').slice(0, 7) }));
                onNotify?.(
                    t('upgrade.upgradeDone', { commit: (res.oldCommit || '').slice(0, 7) }),
                    'success'
                );
            } else {
                const note = res?.rollback?.note || '';
                setLastResult(`${res?.message || ''}${note ? ` — ${note}` : ''}`);
                onNotify?.(t('upgrade.upgradeFailed', { message: res?.message || '', note }), 'error');
            }
        } catch (e: unknown) {
            setLastResult(errorMessage(e) || t('upgrade.opFailed'));
            onNotify?.(t('upgrade.upgradeFailed', { message: errorMessage(e), note: '' }), 'error');
        } finally {
            setUpgrading(false);
        }
    };

    const syncSource = async () => {
        if (syncing) return;
        setSyncing(true);
        try {
            const res = await window.electronAPI?.kernelSyncSource?.(settings, ref.trim() || 'master');
            if (res?.ok) onNotify?.(t('upgrade.syncDone', { count: res.copied || 0 }), 'success');
            else onNotify?.(res?.message || t('upgrade.opFailed'), 'error');
        } catch (e: unknown) {
            onNotify?.(errorMessage(e) || t('upgrade.opFailed'), 'error');
        } finally {
            setSyncing(false);
        }
    };

    const pinFrontend = async (version: string) => {
        if (feBusy) return;
        setFeBusy(version);
        try {
            const res = await window.electronAPI?.installEnvPackage?.(settings, {
                spec: `comfyui-frontend-package==${version}`,
                upgrade: true
            });
            if (res?.ok) {
                const hist = await window.electronAPI?.frontendHistoryPush?.(version);
                if (hist?.ok) setFeHistory(hist.history || []);
                onNotify?.(t('upgrade.pinDone', { version }), 'success');
            } else {
                onNotify?.(res?.message || t('upgrade.opFailed'), 'error');
            }
        } catch (e: unknown) {
            onNotify?.(errorMessage(e) || t('upgrade.opFailed'), 'error');
        } finally {
            setFeBusy('');
        }
    };

    return (
        <div className="grid grid-cols-3 gap-3">
            {/* in-place upgrade */}
            <section className="ui-panel flex flex-col p-4">
                <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                    <ShieldCheck size={15} className="text-brandInk" />
                    {t('upgrade.inplaceTitle')}
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">
                    {t('upgrade.inplaceDesc')}
                </p>
                <div className="mt-3 flex items-center gap-2">
                    <input
                        value={ref}
                        onChange={(e) => setRef(e.target.value)}
                        placeholder={t('upgrade.refPlaceholder')}
                        className="ui-field flex-1 min-w-0 font-mono text-xs"
                    />
                    <button
                        type="button"
                        onClick={() => void upgradeInPlace()}
                        disabled={!ref.trim() || upgrading}
                        className="ui-btn-primary px-3 py-1.5 shrink-0 disabled:opacity-60"
                    >
                        {upgrading ? t('upgrade.upgrading') : t('upgrade.upgradeGo')}
                    </button>
                    {upgrading && (
                        <button
                            type="button"
                            onClick={() => void window.electronAPI?.kernelUpgradeCancel?.()}
                            className="ui-btn-ghost px-2 py-1.5 shrink-0"
                        >
                            <X size={12} />
                            {t('upgrade.cancel')}
                        </button>
                    )}
                </div>
                {lastResult && <div className="mt-2 break-words text-[11px] text-ink-soft">{lastResult}</div>}
            </section>

            {/* source sync */}
            <section className="ui-panel flex flex-col p-4">
                <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                    <GitBranch size={15} className="text-brandInk" />
                    {t('upgrade.syncTitle')}
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">{t('upgrade.syncDesc')}</p>
                <button
                    type="button"
                    onClick={() => void syncSource()}
                    disabled={syncing}
                    className="ui-btn-secondary mt-3 self-start px-3 py-1.5 disabled:opacity-60"
                >
                    {syncing ? t('upgrade.syncing') : t('upgrade.syncGo', { ref: ref.trim() || 'master' })}
                </button>
            </section>

            {/* frontend pin */}
            <section className="ui-panel flex min-h-0 flex-col p-4">
                <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                    <Package size={15} className="text-brandInk" />
                    {t('upgrade.feTitle')}
                    <button
                        type="button"
                        onClick={() => void loadVersions()}
                        className="ml-auto ui-btn-ghost px-2 py-1 text-[11px]"
                    >
                        {t('upgrade.feLoad')}
                    </button>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">{t('upgrade.feDesc')}</p>
                {feHistory.length > 0 && (
                    <div className="mt-2 flex items-center gap-2 text-[11px] text-ink-muted">
                        <RotateCcw size={12} />
                        {t('upgrade.feLast', { version: feHistory[0] })}
                        <button
                            type="button"
                            onClick={() => void pinFrontend(feHistory[0])}
                            disabled={Boolean(feBusy)}
                            className="ui-btn-secondary px-2 py-1 disabled:opacity-60"
                        >
                            {t('upgrade.feRollback')}
                        </button>
                    </div>
                )}
                <div className="mt-2 max-h-40 min-h-0 overflow-y-auto scrollbar-default">
                    {feVersions.length === 0 && (
                        <div className="py-3 text-center text-[11px] text-ink-faint">
                            {t('upgrade.feIdle')}
                        </div>
                    )}
                    {feVersions.map((v) => (
                        <button
                            key={v}
                            type="button"
                            onClick={() => void pinFrontend(v)}
                            disabled={Boolean(feBusy)}
                            className="mt-1 flex w-full items-center justify-between rounded-lg border border-line px-3 py-1.5 text-left text-xs text-ink transition-colors hover:bg-wash disabled:opacity-60"
                        >
                            <span className="font-mono">{v}</span>
                            {feBusy === v ? (
                                <span className="text-[10px] text-ink-muted">{t('upgrade.pinBusy')}</span>
                            ) : (
                                <span className="text-[10px] text-brandInk">{t('upgrade.pinAction')}</span>
                            )}
                        </button>
                    ))}
                </div>
            </section>
        </div>
    );
};

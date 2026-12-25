import React, { useCallback, useEffect, useState } from 'react';
import { History, RotateCcw, Trash2, Loader2, ShieldCheck, AlertTriangle, Camera } from 'lucide-react';
import { AppSettings, SnapshotEntry } from '../types';
import { useTranslation } from '../i18n';
import { resolveError, errorMessage } from '../services/errorText';

const formatTime = (iso: string) => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const shortHash = (commit: string) => (commit ? commit.slice(0, 7) : '—');

type RestoreState = { file: string; percent: number; label: string; phase: 'backup' | 'restore' } | null;

export const SnapshotPage: React.FC<{
    settings: AppSettings;
    onSaveSettings: (settings: AppSettings) => void;
    onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
    onOpenSettings: () => void;
    compactTop?: boolean;
}> = ({ settings, onSaveSettings, onNotify, compactTop = false }) => {
    const { t } = useTranslation();
    const [entries, setEntries] = useState<SnapshotEntry[]>([]);
    const [dir, setDir] = useState('');
    const [restoringLock, setRestoringLock] = useState(false);
    const [loading, setLoading] = useState(false);
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [restore, setRestore] = useState<RestoreState>(null);
    const [confirmFile, setConfirmFile] = useState<string | null>(null);

    const load = useCallback(async () => {
        if (!window.electronAPI?.listSnapshots) return;
        setLoading(true);
        try {
            const result = await window.electronAPI.listSnapshots(settings);
            if (result.ok) {
                setEntries(result.entries || []);
                setDir(result.dir || '');
                setRestoringLock(Boolean(result.restoring));
            } else {
                onNotify?.(resolveError('snapshot.errors', result.code, result.code || 'failed', t), 'error');
            }
        } catch (error) {
            onNotify?.(errorMessage(error), 'error');
        } finally {
            setLoading(false);
        }
    }, [settings, onNotify, t]);

    useEffect(() => {
        load();
    }, [load]);

    // Live progress from the main-process restore, keyed to whichever snapshot file
    // the user is restoring. Cleared when the run settles (done / error).
    useEffect(() => {
        if (!window.electronAPI?.onSnapshotTask) return;
        return window.electronAPI.onSnapshotTask((event) => {
            if (event.type === 'restore-progress') {
                setRestore({
                    file: event.file || '',
                    percent: event.percent || 0,
                    label: event.label || '',
                    phase: event.phase || 'restore'
                });
            } else if (event.type === 'restore-start') {
                setBusy(true);
                setRestore({ file: event.file || '', percent: 0, label: 'start', phase: 'backup' });
            } else if (event.type === 'restore-done') {
                setBusy(false);
                setRestore(null);
                const report = event.report;
                const missing = report?.missing?.length || 0;
                const safety = report?.safetyPath;
                const failedNodes = (report?.nodes || []).filter(
                    (node) => node.checkout === 'failed' || node.toggle === 'failed'
                ).length;
                const failed = report?.core === 'failed' || report?.packages === 'failed' || failedNodes > 0;
                const base = failed ? t('snapshot.restorePartial') : t('snapshot.restoreDone');
                const done = missing ? `${base}（${t('snapshot.missingNote')} ${missing}）` : base;
                onNotify?.(
                    safety ? `${done}｜${t('snapshot.safetyBackupAt')} ${safety}` : done,
                    failed ? 'error' : missing ? 'info' : 'success'
                );
                load();
            } else if (event.type === 'restore-error') {
                setBusy(false);
                setRestore(null);
                onNotify?.(`${t('snapshot.restoreFailed')}: ${event.message || ''}`, 'error');
                load();
            }
        });
    }, [onNotify, load, t]);

    const create = useCallback(async () => {
        if (!window.electronAPI?.createSnapshot || busy) return;
        setBusy(true);
        try {
            const result = await window.electronAPI.createSnapshot(settings, { note });
            if (result.ok) {
                setNote('');
                onNotify?.(t('snapshot.created'), 'success');
                load();
            } else {
                onNotify?.(
                    resolveError(
                        'snapshot.errors',
                        result.code,
                        result.message || result.code || 'failed',
                        t
                    ),
                    'error'
                );
            }
        } finally {
            setBusy(false);
        }
    }, [settings, note, busy, onNotify, load, t]);

    const restoreSnapshot = useCallback(
        async (file: string) => {
            setConfirmFile(null);
            if (!window.electronAPI?.restoreSnapshot || busy) return;
            setBusy(true);
            setRestore({ file, percent: 0, label: 'start', phase: 'backup' });
            try {
                const result = await window.electronAPI.restoreSnapshot(settings, { file });
                if (!result.ok) {
                    setBusy(false);
                    setRestore(null);
                    onNotify?.(
                        resolveError(
                            'snapshot.errors',
                            result.code,
                            result.message || result.code || 'failed',
                            t
                        ),
                        'error'
                    );
                }
                // Success + progress are finalised by the onSnapshotTask listener.
            } catch (error) {
                setBusy(false);
                setRestore(null);
                onNotify?.(errorMessage(error), 'error');
            }
        },
        [settings, busy, onNotify, t]
    );

    const remove = useCallback(
        async (file: string) => {
            if (!window.electronAPI?.deleteSnapshot || busy) return;
            try {
                const result = await window.electronAPI.deleteSnapshot(settings, { file });
                if (result.ok) {
                    onNotify?.(t('snapshot.deleted'), 'success');
                    load();
                } else {
                    onNotify?.(
                        resolveError(
                            'snapshot.errors',
                            result.code,
                            result.message || result.code || 'failed',
                            t
                        ),
                        'error'
                    );
                }
            } catch (error) {
                onNotify?.(errorMessage(error), 'error');
            }
        },
        [settings, busy, onNotify, load, t]
    );

    const toggleAuto = useCallback(
        (next: boolean) => {
            onSaveSettings({ ...settings, snapshotBeforeUpdate: next });
        },
        [settings, onSaveSettings]
    );

    const toggleSafety = useCallback(
        (next: boolean) => {
            onSaveSettings({ ...settings, restoreSafetyBackup: next });
        },
        [settings, onSaveSettings]
    );

    const autoEnabled = settings.snapshotBeforeUpdate !== false;
    const safetyEnabled = settings.restoreSafetyBackup !== false;

    return (
        <div className={`h-full flex flex-col px-6 pb-6 overflow-hidden ${compactTop ? 'pt-2' : 'pt-4'}`}>
            {/* Intro + auto toggle */}
            <div className="rounded-xl border border-line bg-surface-card p-4">
                <div className="flex items-start gap-2.5">
                    <ShieldCheck size={18} className="mt-0.5 shrink-0 text-brand" />
                    <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-ink-bright">{t('snapshot.title')}</div>
                        <div className="mt-0.5 text-[11px] leading-4 text-ink-faint">
                            {t('snapshot.intro')}
                        </div>
                    </div>
                </div>
                <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-ink-soft">
                    <input
                        type="checkbox"
                        checked={autoEnabled}
                        onChange={(event) => toggleAuto(event.target.checked)}
                        disabled={busy}
                        className="ui-checkbox"
                    />
                    {t('snapshot.autoBeforeUpdate')}
                </label>
                <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-ink-soft">
                    <input
                        type="checkbox"
                        checked={safetyEnabled}
                        onChange={(event) => toggleSafety(event.target.checked)}
                        disabled={busy}
                        className="ui-checkbox"
                    />
                    {t('snapshot.autoSafetyBackup')}
                </label>
            </div>

            {/* Create row */}
            <div className="mt-3 rounded-xl border border-line bg-surface-card p-4">
                <div className="flex items-center gap-3">
                    <input
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                        placeholder={t('snapshot.notePlaceholder')}
                        maxLength={200}
                        disabled={busy}
                        className="ui-field min-w-0 flex-1 text-xs"
                    />
                    <button
                        onClick={create}
                        disabled={busy || loading || restoringLock}
                        className="ui-btn-primary shrink-0 px-4 py-2"
                    >
                        {busy ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
                        {t('snapshot.create')}
                    </button>
                </div>
                {dir ? (
                    <div className="mt-2 truncate text-[11px] text-ink-faint" title={dir}>
                        {dir}
                    </div>
                ) : null}
            </div>

            {/* Restore progress banner */}
            {restore ? (
                <div className="mt-3 rounded-xl border border-brand/40 bg-brand/10 p-3">
                    <div className="flex items-center gap-2 text-xs text-ink-bright">
                        <Loader2 size={14} className="animate-spin" />
                        {restore.label === 'start'
                            ? t('snapshot.restoringStart')
                            : restore.phase === 'backup'
                              ? restore.label === 'scan'
                                  ? t('snapshot.backupScanning')
                                  : t('snapshot.backupCopying')
                              : t('snapshot.restoring')}
                        {restore.label === 'start' || restore.label === 'scan' ? null : (
                            <span className="ml-auto tabular-nums">{restore.percent}%</span>
                        )}
                    </div>
                    <div className="mt-2 h-1 overflow-hidden rounded bg-wash">
                        <div
                            className="h-full bg-brand transition-[width] duration-200"
                            style={{ width: `${restore.percent}%` }}
                        />
                    </div>
                </div>
            ) : null}

            {/* List */}
            <div className="mt-3 flex min-h-0 flex-1 flex-col rounded-xl border border-line bg-surface-card">
                <div className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-xs text-ink-muted">
                    <History size={14} />
                    {t('snapshot.history')}
                    <span className="tabular-nums text-ink-faint">{entries.length}</span>
                    {restoringLock ? (
                        <span className="ml-auto flex items-center gap-1 text-[11px] text-statusDanger">
                            <AlertTriangle size={12} /> {t('snapshot.locked')}
                        </span>
                    ) : null}
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
                    {loading && !entries.length ? (
                        <div className="flex items-center justify-center gap-2 py-10 text-xs text-ink-faint">
                            <Loader2 size={14} className="animate-spin" /> {t('snapshot.loading')}
                        </div>
                    ) : entries.length ? (
                        entries.map((entry) => {
                            const disabled = busy || restoringLock || Boolean(entry.error);
                            return (
                                <div
                                    key={entry.file}
                                    className="mb-1.5 rounded-lg border border-transparent px-3 py-2 transition-colors last:mb-0 hover:border-line hover:bg-wash"
                                >
                                    {entry.error ? (
                                        <div className="flex items-center gap-2 text-[11px] text-statusDanger">
                                            <AlertTriangle size={12} />
                                            <span className="min-w-0 flex-1 truncate">{entry.file}</span>
                                            <span className="shrink-0">{entry.error}</span>
                                            <button
                                                onClick={() => remove(entry.file)}
                                                disabled={busy}
                                                className="ui-btn-ghost shrink-0 px-2 py-0.5 text-[11px] text-statusDanger"
                                            >
                                                <Trash2 size={12} />
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="flex items-center gap-3">
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-2">
                                                    <span className="text-xs font-medium text-ink-bright">
                                                        {formatTime(entry.created)}
                                                    </span>
                                                    <span
                                                        className={`rounded px-1.5 py-0.5 text-[10px] ${
                                                            entry.source === 'before-update'
                                                                ? 'bg-brand/15 text-brand'
                                                                : 'bg-wash text-ink-faint'
                                                        }`}
                                                    >
                                                        {entry.source === 'before-update'
                                                            ? t('snapshot.sourceUpdate')
                                                            : t('snapshot.sourceManual')}
                                                    </span>
                                                </div>
                                                {entry.note ? (
                                                    <div className="mt-0.5 truncate text-[11px] text-ink-soft">
                                                        {entry.note}
                                                    </div>
                                                ) : null}
                                                <div className="mt-0.5 truncate text-[11px] text-ink-faint tabular-nums">
                                                    {t('snapshot.core')} {shortHash(entry.core.commit)}
                                                    {entry.core.branch
                                                        ? ` · ${entry.core.branch}`
                                                        : ''} · {entry.nodeCount} {t('snapshot.nodes')} ·{' '}
                                                    {entry.packageCount} {t('snapshot.packages')}
                                                </div>
                                            </div>
                                            <button
                                                onClick={() => setConfirmFile(entry.file)}
                                                disabled={disabled}
                                                title={t('snapshot.restore')}
                                                data-tip-placement="top"
                                                className="ui-btn-secondary shrink-0 px-2.5 py-1 text-[11px]"
                                            >
                                                <RotateCcw size={12} /> {t('snapshot.restore')}
                                            </button>
                                            <button
                                                onClick={() => remove(entry.file)}
                                                disabled={disabled}
                                                title={t('snapshot.delete')}
                                                data-tip-placement="top"
                                                className="ui-btn-ghost shrink-0 px-2 py-1 text-[11px] text-statusDanger"
                                            >
                                                <Trash2 size={12} />
                                            </button>
                                        </div>
                                    )}
                                </div>
                            );
                        })
                    ) : (
                        <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-ink-faint">
                            <History size={22} className="text-ink-faint" />
                            {t('snapshot.empty')}
                        </div>
                    )}
                </div>
            </div>

            {/* Restore confirmation */}
            {confirmFile ? (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6">
                    <div className="w-full max-w-md rounded-xl border border-line bg-surface-card p-5 shadow-xl">
                        <div className="flex items-center gap-2 text-sm font-medium text-ink-bright">
                            <AlertTriangle size={16} className="text-statusDanger" />
                            {t('snapshot.confirmTitle')}
                        </div>
                        <p className="mt-2 text-xs leading-5 text-ink-soft">{t('snapshot.confirmBody')}</p>
                        <div className="mt-4 flex justify-end gap-2">
                            <button
                                onClick={() => setConfirmFile(null)}
                                className="ui-btn-secondary px-3 py-1.5 text-xs"
                            >
                                {t('snapshot.cancel')}
                            </button>
                            <button
                                onClick={() => restoreSnapshot(confirmFile)}
                                className="ui-btn-primary px-3 py-1.5 text-xs"
                                autoFocus
                            >
                                <RotateCcw size={13} /> {t('snapshot.restore')}
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}
        </div>
    );
};

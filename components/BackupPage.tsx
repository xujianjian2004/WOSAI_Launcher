import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    Archive, HardDriveDownload, HardDriveUpload, FolderSymlink, ShieldCheck,
    FolderOpen, Loader2, Play, Ban, CheckCircle2, AlertTriangle, X, FileText
} from 'lucide-react';
import { AppSettings, BackupCheck, BackupHistoryItem, BackupMode, BackupRunResult, BackupTaskEvent } from '../types';
import { useTranslation } from '../i18n';

const GB = 1073741824;
const MB = 1048576;

const bytes = (value?: number | null) => {
    if (!value) return '0 GB';
    return value >= GB ? `${(value / GB).toFixed(2)} GB` : `${(value / MB).toFixed(1)} MB`;
};

const formatTime = (iso: string) => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const MODES: { id: BackupMode; icon: React.ReactNode; titleKey: string; descKey: string }[] = [
    { id: 'backup', icon: <HardDriveDownload size={16} />, titleKey: 'backup.modeBackup', descKey: 'backup.modeBackupDesc' },
    { id: 'restore', icon: <HardDriveUpload size={16} />, titleKey: 'backup.modeRestore', descKey: 'backup.modeRestoreDesc' },
    { id: 'migrate', icon: <FolderSymlink size={16} />, titleKey: 'backup.modeMigrate', descKey: 'backup.modeMigrateDesc' }
];

export const BackupPage: React.FC<{
    settings: AppSettings;
    onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
    compactTop?: boolean;
}> = ({ settings, onNotify, compactTop = false }) => {
    const { t } = useTranslation();
    const [mode, setMode] = useState<BackupMode>('backup');
    const [picked, setPicked] = useState('');
    const [check, setCheck] = useState<BackupCheck | null>(null);
    const [scanning, setScanning] = useState(false);
    const [running, setRunning] = useState(false);
    const [stage, setStage] = useState('');
    const [progress, setProgress] = useState<{ copied: number; total: number; bytes: number } | null>(null);
    const [logs, setLogs] = useState<string[]>([]);
    const [result, setResult] = useState<BackupRunResult | null>(null);
    const [safetyBackup, setSafetyBackup] = useState(true);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [logTab, setLogTab] = useState<'log' | 'history'>('log');
    const [history, setHistory] = useState<BackupHistoryItem[]>([]);
    const logRef = useRef<HTMLDivElement>(null);

    const loadHistory = useCallback(async () => {
        if (!window.electronAPI?.getBackupHistory) return;
        const result = await window.electronAPI.getBackupHistory();
        if (result.ok) setHistory(result.items || []);
    }, []);

    useEffect(() => {
        loadHistory();
    }, [loadHistory]);

    const appendLog = useCallback((line: string) => {
        const text = String(line || '').trim();
        if (!text) return;
        setLogs(previous => [...previous, text].slice(-300));
    }, []);

    const precheck = useCallback(async (target: string) => {
        if (!window.electronAPI?.backupPrecheck) return;
        setScanning(true);
        try {
            const information = await window.electronAPI.backupPrecheck(settings, { target });
            if (information && information.ok) setCheck(information);
            else setCheck({ ok: false, code: information?.code });
        } catch (error) {
            console.error('[Backup] precheck failed:', error);
            setCheck({ ok: false, code: 'FAILED' });
        } finally {
            setScanning(false);
        }
    }, [settings]);

    useEffect(() => {
        precheck(mode === 'restore' ? '' : picked);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [settings.comfyDir, settings.pythonPath, mode]);

    useEffect(() => {
        if (mode === 'restore') return;
        if (picked) precheck(picked);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [picked]);

    useEffect(() => {
        if (!window.electronAPI?.onBackupTask) return;
        const off = window.electronAPI.onBackupTask((event: BackupTaskEvent) => {
            if (event.type === 'scan-start') {
                setScanning(true);
            } else if (event.type === 'scan' || event.type === 'scan-done') {
                if (event.type === 'scan-done') setScanning(false);
            } else if (event.type === 'stage') {
                setStage(event.label || '');
                setProgress(event.totalFiles ? { copied: 0, total: event.totalFiles, bytes: 0 } : null);
            } else if (event.type === 'progress') {
                setProgress({ copied: event.copied || 0, total: event.totalFiles || 0, bytes: event.bytes || 0 });
            } else if (event.type === 'log' && event.line) {
                appendLog(event.line);
            } else if (event.type === 'done') {
                setRunning(false);
                setStage('');
                if (event.code === 'CANCELLED') appendLog(t('backup.cancelled'));
            }
        });
        return off;
    }, [appendLog, t]);

    useEffect(() => {
        if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
    }, [logs]);

    const pickDirectory = async () => {
        const dir = await window.electronAPI.selectDirectory();
        if (!dir) return;
        setPicked(dir);
        setResult(null);
    };

    const start = async () => {
        setConfirmOpen(false);
        setResult(null);
        setLogs([]);
        setRunning(true);
        setProgress(null);
        try {
            const outcome = await window.electronAPI.runBackup(settings, {
                mode,
                target: picked,
                safetyBackup
            });
            setResult(outcome);
            if (outcome.ok) {
                onNotify?.(t('backup.doneToast', { mode: t(`backup.mode${mode === 'backup' ? 'Backup' : mode === 'restore' ? 'Restore' : 'Migrate'}`) }), 'success');
                loadHistory();
            } else if (outcome.code !== 'CANCELLED') {
                onNotify?.(t(`backup.errors.${outcome.code || 'FAILED'}`) === `backup.errors.${outcome.code || 'FAILED'}`
                    ? (outcome.code || 'failed')
                    : t(`backup.errors.${outcome.code || 'FAILED'}`), 'error');
            }
        } finally {
            setRunning(false);
            setStage('');
        }
    };

    const percent = progress && progress.total > 0
        ? Math.min(100, (progress.copied / progress.total) * 100)
        : (progress && progress.copied > 0 ? 5 : 0);

    const sizeInsufficient = Boolean(check?.ok && check.bytes && check.free && mode !== 'restore' && check.free < check.bytes);
    const sizeTight = Boolean(check?.ok && check.bytes && check.free && mode !== 'restore' && check.free >= check.bytes && check.free < check.bytes * 2);
    const sourceLabel = mode === 'restore' ? t('backup.sourceBackup') : t('backup.sourceEnv');
    const targetLabel = mode === 'restore' ? t('backup.targetEnv') : (mode === 'migrate' ? t('backup.targetNew') : t('backup.targetBackup'));
    const canStart = Boolean(picked) && !running && !scanning && Boolean(check?.ok);

    return (
        <div className={`h-full flex flex-col px-6 pb-6 overflow-hidden ${compactTop ? 'pt-2' : 'pt-4'}`}>
            {/* Mode */}
            <div className="rounded-xl border border-gray-700 bg-gray-800 p-2">
                <div className="grid gap-2 md:grid-cols-3">
                    {MODES.map(entry => {
                        const selected = mode === entry.id;
                        return (
                            <button
                                key={entry.id}
                                onClick={() => { if (!running) { setMode(entry.id); setResult(null); } }}
                                disabled={running}
                                className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-[background-color,border-color] duration-150 ${selected
                                    ? 'border-brand bg-brand/10'
                                    : 'border-transparent hover:bg-wash'}`}
                            >
                                <span className={`mt-0.5 ${selected ? 'text-brand' : 'text-gray-500'}`}>{entry.icon}</span>
                                <span className="min-w-0">
                                    <span className={`block text-sm font-medium ${selected ? 'text-gray-100' : 'text-gray-300'}`}>
                                        {t(entry.titleKey)}
                                    </span>
                                    <span className="mt-0.5 block text-[11px] leading-4 text-gray-500">{t(entry.descKey)}</span>
                                </span>
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Paths */}
            <div className="mt-3 rounded-xl border border-gray-700 bg-gray-800 p-4">
                <div className="flex items-center gap-3 py-1">
                    <span className="w-[150px] shrink-0 text-sm text-gray-300">{sourceLabel}</span>
                    {mode === 'restore' ? (
                        <>
                            <input
                                value={picked}
                                onChange={event => setPicked(event.target.value)}
                                placeholder={t('backup.pickBackup')}
                                className="ui-field min-w-0 flex-1 tabular-nums text-xs"
                            />
                            <button onClick={pickDirectory} disabled={running} className="ui-btn-secondary shrink-0 px-3 py-2">
                                <FolderOpen size={14} /> {t('backup.browse')}
                            </button>
                        </>
                    ) : (
                        <span className="min-w-0 flex-1 truncate tabular-nums text-xs text-gray-400" title={check?.envRoot || ''}>
                            {check?.envRoot || t('backup.envUnknown')}
                        </span>
                    )}
                </div>

                <div className="mt-2 flex items-center gap-3 border-t border-gray-700/70 py-1 pt-3">
                    <span className="w-[150px] shrink-0 text-sm text-gray-300">{targetLabel}</span>
                    {mode === 'restore' ? (
                        <span className="min-w-0 flex-1 truncate tabular-nums text-xs text-gray-400" title={check?.envRoot || ''}>
                            {check?.envRoot || t('backup.envUnknown')}
                        </span>
                    ) : (
                        <>
                            <input
                                value={picked}
                                onChange={event => setPicked(event.target.value)}
                                placeholder={mode === 'migrate' ? t('backup.pickNew') : t('backup.pickTarget')}
                                className="ui-field min-w-0 flex-1 tabular-nums text-xs"
                            />
                            <button onClick={pickDirectory} disabled={running} className="ui-btn-secondary shrink-0 px-3 py-2">
                                <FolderOpen size={14} /> {t('backup.browse')}
                            </button>
                        </>
                    )}
                </div>
            </div>

            {/* Precheck */}
            <div className="mt-3 rounded-xl border border-gray-700 bg-gray-800 p-4">
                <div className="flex items-center gap-3 text-xs text-gray-400">
                    <span>{t('backup.envSize')} <b className="tabular-nums text-gray-200">{bytes(check?.bytes)}</b></span>
                    <span className="text-gray-600">·</span>
                    <span>{t('backup.fileCount')} <b className="tabular-nums text-gray-200">{check?.files ?? 0}</b></span>
                    <span className="text-gray-600">·</span>
                    <span>{t('backup.targetFree')} <b className="tabular-nums text-gray-200">{check?.free ? bytes(check.free) : '—'}</b></span>
                    {scanning && (
                        <span className="flex items-center gap-1 text-gray-500">
                            <Loader2 size={11} className="animate-spin" /> {t('backup.scanning')}
                        </span>
                    )}
                </div>

                {sizeInsufficient && (
                    <div className="mt-2 flex items-start gap-2 rounded-lg border border-statusDangerBorder bg-statusDangerSoft px-3 py-2 text-xs text-statusDanger">
                        <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                        {t('backup.spaceInsufficient', { free: bytes(check?.free), need: bytes(check?.bytes) })}
                    </div>
                )}
                {sizeTight && (
                    <div className="mt-2 flex items-start gap-2 rounded-lg border border-statusWarningBorder bg-statusWarningSoft px-3 py-2 text-xs text-statusWarning">
                        <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                        {t('backup.spaceTight', { free: bytes(check?.free), need: bytes(check?.bytes) })}
                    </div>
                )}
                {!sizeInsufficient && !sizeTight && check?.ok && mode !== 'restore' && picked && (
                    <div className="mt-2 flex items-center gap-2 rounded-lg border border-statusSuccessBorder bg-statusSuccessSoft px-3 py-2 text-xs text-statusSuccess">
                        <CheckCircle2 size={13} /> {t('backup.spaceOk')}
                    </div>
                )}

                {mode === 'restore' && (
                    <label className="mt-2 flex items-start gap-2 rounded-lg border border-gray-700/70 bg-gray-900/40 px-3 py-2 text-xs text-gray-300">
                        <input
                            type="checkbox"
                            checked={safetyBackup}
                            onChange={event => setSafetyBackup(event.target.checked)}
                            className="mt-0.5 accent-[color:var(--brand)]"
                        />
                        <span>
                            <span className="flex items-center gap-1.5 font-medium text-gray-200">
                                <ShieldCheck size={13} className="text-statusSuccess" />
                                {t('backup.safetyTitle')}
                            </span>
                            <span className="mt-0.5 block leading-5 text-gray-500">{t('backup.safetyDesc')}</span>
                        </span>
                    </label>
                )}
            </div>

            {/* Action */}
            <div className="mt-3 rounded-xl border border-gray-700 bg-gray-800 p-4">
                <div className="flex items-center gap-3">
                    <button
                        onClick={() => setConfirmOpen(true)}
                        disabled={!canStart}
                        className="ui-btn-primary px-4 py-2"
                    >
                        <Play size={14} />
                        {t(mode === 'backup' ? 'backup.startBackup' : mode === 'restore' ? 'backup.startRestore' : 'backup.startMigrate')}
                    </button>
                    {running ? (
                        <>
                            <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-700">
                                <div
                                    className="h-full rounded-full bg-brand transition-[width] duration-300 ease-out"
                                    style={{ width: `${percent}%` }}
                                />
                            </div>
                            <span className="shrink-0 tabular-nums text-[11px] text-gray-400">
                                {progress ? `${Math.round(percent)}% · ${progress.copied}/${progress.total || '?'}` : '…'}
                            </span>
                            <button onClick={() => window.electronAPI.cancelBackup()} className="ui-btn-ghost px-2 py-1 text-[11px] text-statusDanger">
                                <Ban size={12} /> {t('backup.cancel')}
                            </button>
                        </>
                    ) : (
                        <span className="text-[11px] text-gray-500">{stage || t('backup.idleHint')}</span>
                    )}
                </div>

                {result && (
                    <div className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${result.ok
                        ? 'border-statusSuccessBorder bg-statusSuccessSoft text-statusSuccess'
                        : 'border-statusDangerBorder bg-statusDangerSoft text-statusDanger'}`}>
                        {result.ok ? <CheckCircle2 size={13} className="mt-0.5 shrink-0" /> : <AlertTriangle size={13} className="mt-0.5 shrink-0" />}
                        <span className="min-w-0 break-words">
                            {result.ok
                                ? t('backup.resultOk', { count: result.copied || 0, seconds: result.seconds || 0 })
                                : t('backup.resultFailed', { code: result.code || '' })}
                            {result.safetyPath && <span className="ml-1 text-gray-500">{t('backup.safetyPath', { path: result.safetyPath })}</span>}
                        </span>
                    </div>
                )}
            </div>

            {/* Log / history */}
            <div className="mt-3 flex min-h-0 flex-1 flex-col rounded-xl border border-gray-700 bg-gray-800">
                <div className="flex items-center gap-2 border-b border-gray-700/70 px-4 py-2">
                    <FileText size={13} className="text-gray-500" />
                    <button
                        onClick={() => setLogTab('log')}
                        className={`text-xs font-semibold transition-colors ${logTab === 'log' ? 'text-gray-100' : 'text-gray-500 hover:text-gray-300'}`}
                    >
                        {t('backup.logTitle')}
                    </button>
                    <button
                        onClick={() => setLogTab('history')}
                        className={`text-xs font-semibold transition-colors ${logTab === 'history' ? 'text-gray-100' : 'text-gray-500 hover:text-gray-300'}`}
                    >
                        {t('backup.historyTitle')}{history.length ? ` (${history.length})` : ''}
                    </button>
                    <span className="text-[11px] text-gray-500">
                        {logTab === 'log' ? t('backup.logHint') : t('backup.historyHint')}
                    </span>
                    <div className="ml-auto flex gap-1.5">
                        {logTab === 'log' ? (
                            <>
                                <button
                                    onClick={() => navigator.clipboard.writeText(logs.join('\n'))}
                                    disabled={!logs.length}
                                    className="ui-btn-ghost px-2 py-1 text-[11px]"
                                >
                                    {t('environment.copy')}
                                </button>
                                <button onClick={() => setLogs([])} disabled={!logs.length} className="ui-btn-ghost px-2 py-1 text-[11px]">
                                    <X size={12} /> {t('environment.clearLog')}
                                </button>
                            </>
                        ) : (
                            <button
                                onClick={async () => {
                                    await window.electronAPI.clearBackupHistory();
                                    setHistory([]);
                                }}
                                disabled={!history.length}
                                className="ui-btn-ghost px-2 py-1 text-[11px]"
                            >
                                <X size={12} /> {t('backup.historyClear')}
                            </button>
                        )}
                    </div>
                </div>

                {logTab === 'log' ? (
                    <div ref={logRef} className="flex-1 overflow-y-auto scrollbar-default px-4 py-2 font-mono text-[11px] leading-5">
                        {logs.length === 0
                            ? <div className="text-gray-500">{t('backup.logEmpty')}</div>
                            : logs.map((line, index) => (
                                <div key={index} className={`break-all ${/error|failed|拒绝访问/i.test(line) ? 'text-statusDanger' : 'text-gray-400'}`}>
                                    {line}
                                </div>
                            ))}
                    </div>
                ) : (
                    <div className="flex-1 overflow-y-auto scrollbar-default">
                        {history.length === 0 ? (
                            <div className="px-4 py-3 text-[11px] text-gray-500">{t('backup.historyEmpty')}</div>
                        ) : history.map((item, index) => (
                            <div
                                key={`${item.at}-${index}`}
                                className="flex items-center gap-3 border-b border-gray-700/60 px-4 py-2 text-[11px] last:border-b-0"
                            >
                                <span className="w-[132px] shrink-0 tabular-nums text-gray-400">{formatTime(item.at)}</span>
                                <span className="w-[68px] shrink-0 text-gray-300">
                                    {t(`backup.mode${item.mode === 'backup' ? 'Backup' : item.mode === 'restore' ? 'Restore' : 'Migrate'}`)}
                                </span>
                                <span className="min-w-0 flex-1 truncate tabular-nums text-gray-500" title={item.target}>{item.target}</span>
                                <span className="shrink-0 tabular-nums text-gray-400">{bytes(item.bytes)}</span>
                                <span className="w-[52px] shrink-0 text-right tabular-nums text-gray-500">{item.seconds}s</span>
                                <button
                                    onClick={() => window.electronAPI.revealPath(item.target)}
                                    className="ui-btn-ghost shrink-0 px-2 py-0.5 text-[11px]"
                                    title={t('backup.historyOpen')}
                                >
                                    <FolderOpen size={12} />
                                </button>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {confirmOpen && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-label={t('backup.confirmTitle')}
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 animate-backdrop-in"
                    onClick={() => setConfirmOpen(false)}
                >
                    <div className="w-[480px] rounded-lg border border-gray-700 bg-gray-800 shadow-xl animate-modal-in" onClick={event => event.stopPropagation()}>
                        <div className="flex items-center justify-between border-b border-gray-700 px-5 py-3">
                            <div className="flex items-center gap-2 font-semibold text-gray-100">
                                <Archive size={16} className="text-brand" />
                                {t('backup.confirmTitle')}
                            </div>
                            <button onClick={() => setConfirmOpen(false)} className="text-gray-500 hover:text-gray-300" aria-label={t('common.cancel')}>
                                <X size={16} />
                            </button>
                        </div>
                        <div className="space-y-2 px-5 py-4 text-sm">
                            <p className="text-gray-300">{t(`backup.confirm${mode === 'backup' ? 'Backup' : mode === 'restore' ? 'Restore' : 'Migrate'}`)}</p>
                            <p className="break-all tabular-nums text-[11px] text-gray-500">{picked}</p>
                            {mode === 'restore' && safetyBackup && (
                                <p className="text-[11px] text-gray-400">{t('backup.confirmSafety')}</p>
                            )}
                        </div>
                        <div className="flex justify-end gap-2 border-t border-gray-700 px-5 py-3">
                            <button onClick={() => setConfirmOpen(false)} className="ui-btn-secondary px-4 py-1.5">{t('common.cancel')}</button>
                            <button onClick={start} className="ui-btn-primary px-4 py-1.5" autoFocus>{t('backup.confirmStart')}</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

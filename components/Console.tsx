import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
    Terminal,
    Trash2,
    Play,
    Square,
    Download,
    FileArchive,
    X,
    ArrowDown,
    Loader2,
    Network,
    RefreshCw
} from 'lucide-react';
import { LogEntry, AppStatus } from '../types';
import { useTranslation } from '../i18n';
import { computeWindow, estimateRowHeight } from '../services/virtualWindow';
import { errorMessage } from '../services/errorText';

// One rendered log line. Memoized so a 60ms batch append never re-renders the
// hundreds of rows that did not change.
const LogRow = React.memo(
    ({ log, register }: { log: LogEntry; register: (id: number, el: HTMLDivElement | null) => void }) => (
        <div
            ref={(el) => register(log.id, el)}
            className="break-all flex gap-2 hover:bg-wash px-0.5 pt-0.5 pb-[6px] rounded"
        >
            <span className="text-ink-muted select-none shrink-0">[{log.timestamp}]</span>
            <span
                className={`${
                    log.type === 'error'
                        ? 'text-statusDanger'
                        : log.type === 'system'
                          ? 'text-brandInk font-bold'
                          : 'text-ink-soft'
                }`}
            >
                {log.message}
            </span>
        </div>
    )
);
LogRow.displayName = 'LogRow';

interface ConsoleProps {
    logs: LogEntry[];
    status: AppStatus;
    onOpenCmd: () => void;
    onClearLogs: () => void;
    onStart: () => void;
    onStop: () => void;
    onNotify?: (message: string, type: 'info' | 'error' | 'system') => void;
}

export const Console: React.FC<ConsoleProps> = ({
    logs,
    status,
    onOpenCmd,
    onClearLogs,
    onStart,
    onStop,
    onNotify
}) => {
    const { t } = useTranslation();
    const logsEndRef = useRef<HTMLDivElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);
    const [showExport, setShowExport] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [bundling, setBundling] = useState(false);
    const [showClearConfirm, setShowClearConfirm] = useState(false);
    const [autoScroll, setAutoScroll] = useState(true);
    const [hiddenCount, setHiddenCount] = useState(0);

    // --- port diagnostics -----------------------------------------------------
    // One slim strip under the header: the ComfyUI port, who owns it when it is
    // taken, and a two-step kill (destructive, so it never fires on one click).
    type PortState = { port: number; inUse: boolean; owners: Array<{ pid: number; name: string }> };
    const [portState, setPortState] = useState<PortState | null>(null);
    const [probingPort, setProbingPort] = useState(false);
    const [pendingKill, setPendingKill] = useState<number | null>(null);

    const refreshPort = useCallback(async () => {
        if (!window.electronAPI?.getPortStatus) return;
        setProbingPort(true);
        try {
            const res = await window.electronAPI.getPortStatus();
            if (res?.ok)
                setPortState({ port: res.port ?? 8188, inUse: Boolean(res.inUse), owners: res.owners || [] });
            else onNotify?.(t('console.portProbeFailed', { error: res?.message || '' }), 'error');
        } catch (error: unknown) {
            onNotify?.(t('console.portProbeFailed', { error: errorMessage(error) }), 'error');
        } finally {
            setProbingPort(false);
            setPendingKill(null);
        }
    }, [onNotify, t]);

    // Probe once on mount. Deliberately NOT keyed on refreshPort: App re-renders
    // on every log batch and would otherwise re-run netstat dozens of times a
    // minute; the manual refresh button covers the live case.
    const refreshPortRef = useRef(refreshPort);
    refreshPortRef.current = refreshPort;
    useEffect(() => {
        void refreshPortRef.current();
    }, []);

    const killOwner = async (owner: { pid: number; name: string }) => {
        // First click arms, second click fires — the strip itself is the confirm.
        if (pendingKill !== owner.pid) {
            setPendingKill(owner.pid);
            return;
        }
        try {
            const res = await window.electronAPI?.killPortOwner?.(owner.pid);
            if (res?.ok) onNotify?.(t('console.portKilled', { name: owner.name, pid: owner.pid }), 'system');
            else onNotify?.(t('console.portKillFailed', { error: res?.message || '' }), 'error');
        } catch (error: unknown) {
            onNotify?.(t('console.portKillFailed', { error: errorMessage(error) }), 'error');
        }
        void refreshPort();
    };

    // --- virtualization -------------------------------------------------------
    // Measured heights per row id; unrendered rows fall back to an estimate.
    const heightsRef = useRef(new Map<number, number>());
    const [scrollBox, setScrollBox] = useState({ top: 0, height: 600 });
    const rafPending = useRef(false);

    const measure = useCallback(() => {
        const el = scrollRef.current;
        if (!el) return;
        setScrollBox((prev) =>
            prev.top === el.scrollTop && prev.height === el.clientHeight
                ? prev
                : { top: el.scrollTop, height: el.clientHeight }
        );
    }, []);

    const scheduleMeasure = useCallback(() => {
        if (rafPending.current) return;
        rafPending.current = true;
        requestAnimationFrame(() => {
            rafPending.current = false;
            measure();
        });
    }, [measure]);

    const register = useCallback((id: number, el: HTMLDivElement | null) => {
        if (!el) return;
        const h = el.offsetHeight;
        if (h > 0 && heightsRef.current.get(id) !== h) heightsRef.current.set(id, h);
    }, []);

    const heightAt = useCallback(
        (index: number) => {
            const log = logs[index];
            if (!log) return 24;
            return heightsRef.current.get(log.id) ?? estimateRowHeight(log.message.length);
        },
        [logs]
    );

    const total = logs.length;
    const win = computeWindow(total, scrollBox.top, scrollBox.height, heightAt);

    // Prune cached heights for rows the bounded buffer has dropped.
    useEffect(() => {
        const map = heightsRef.current;
        if (!logs.length) {
            map.clear();
            return;
        }
        const min = logs[0].id;
        for (const key of map.keys()) if (key < min) map.delete(key);
    }, [logs]);

    useEffect(() => {
        measure(); // real viewport height on mount
        window.addEventListener('resize', scheduleMeasure);
        return () => window.removeEventListener('resize', scheduleMeasure);
    }, [measure, scheduleMeasure]);
    // --------------------------------------------------------------------------

    // Follow new output, but never fight the user: once they scroll up the
    // viewport stays put and a "new logs" pill counts what arrived (per batch).
    const lastLenRef = useRef(0);
    useEffect(() => {
        const delta = logs.length - lastLenRef.current;
        lastLenRef.current = logs.length;
        if (autoScroll) {
            logsEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
        } else if (delta > 0) {
            setHiddenCount((count) => count + delta);
        }
    }, [logs, autoScroll]);

    const handleScroll = () => {
        scheduleMeasure();
        const el = scrollRef.current;
        if (!el) return;
        const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        if (atBottom !== autoScroll) {
            setAutoScroll(atBottom);
            if (atBottom) setHiddenCount(0);
        }
    };

    const jumpToLatest = () => {
        setAutoScroll(true);
        setHiddenCount(0);
        logsEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    };

    useEffect(() => {
        if (!showExport && !showClearConfirm) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                if (exporting || bundling) return;
                setShowExport(false);
                setShowClearConfirm(false);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [showExport, showClearConfirm, exporting, bundling]);

    const isRunning = status === AppStatus.RUNNING || status === AppStatus.STARTING;

    const buildLogContent = () =>
        logs.map((log) => `[${log.timestamp}] [${log.type.toUpperCase()}] ${log.message}`).join('\n');

    const handleExport = async () => {
        if (!logs.length) {
            setShowExport(false);
            onNotify?.(t('console.exportEmpty'), 'error');
            return;
        }
        setExporting(true);
        try {
            const result = await window.electronAPI.exportLogs({
                content: buildLogContent(),
                fileName: `vlauncher-log-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.txt`
            });
            setShowExport(false);
            if (result.canceled) {
                onNotify?.(t('console.exportCanceled'), 'info');
            } else if (result.success) {
                onNotify?.(t('console.exportSuccess', { path: result.filePath || '' }), 'system');
            } else {
                onNotify?.(t('console.exportFailed', { error: result.error || '' }), 'error');
            }
        } catch (error) {
            setShowExport(false);
            onNotify?.(t('console.exportFailed', { error: String(error) }), 'error');
        } finally {
            setExporting(false);
        }
    };

    const confirmClear = () => {
        onClearLogs();
        setShowClearConfirm(false);
    };

    // Generate the full diagnostic bundle. Reuses the same visible console buffer the
    // .txt export writes, so both outputs come from one place in the UI.
    const handleBundle = async () => {
        if (!logs.length) {
            setShowExport(false);
            onNotify?.(t('console.exportEmpty'), 'error');
            return;
        }
        setBundling(true);
        try {
            const result = await window.electronAPI.createLogPackage({ consoleLog: buildLogContent() });
            setShowExport(false);
            if (result.canceled) {
                onNotify?.(t('console.exportCanceled'), 'info');
            } else if (result.ok) {
                onNotify?.(t('console.bundleSuccess', { path: result.zipPath || '' }), 'system');
            } else {
                onNotify?.(
                    t('console.bundleFailed', { error: result.message || result.code || '' }),
                    'error'
                );
            }
        } catch (error) {
            setShowExport(false);
            onNotify?.(t('console.bundleFailed', { error: String(error) }), 'error');
        } finally {
            setBundling(false);
        }
    };

    return (
        <div className="h-full flex flex-col bg-gray-950">
            {/* Header */}
            <div className="h-14 bg-surface-page border-b border-line-faint flex items-center justify-between px-6 shrink-0">
                <div className="flex items-center gap-2 text-ink font-semibold">
                    <Terminal size={18} className="text-blue-500" />
                    {t('console.title')}
                </div>

                <div className="flex items-center gap-2">
                    {/* The three actions you came for, in the order you need them. */}
                    <button
                        onClick={() => setShowExport(true)}
                        disabled={!logs.length}
                        className={`ui-btn-secondary h-8 px-3 ${logs.length ? '' : 'opacity-45 cursor-not-allowed'}`}
                        title={t('console.exportTip')}
                        data-tip-placement="top"
                    >
                        <Download size={13} />
                        {t('console.export')}
                    </button>

                    <button
                        onClick={onStop}
                        disabled={!isRunning}
                        className={`ui-btn h-8 px-3 border ${
                            isRunning
                                ? 'ui-btn-danger'
                                : 'bg-surface-card border-line text-ink-faint cursor-not-allowed'
                        }`}
                        title={t('console.stop')}
                        data-tip-placement="top"
                    >
                        <Square size={12} fill={isRunning ? 'currentColor' : 'none'} />
                        {t('console.stopShort')}
                    </button>

                    <button
                        onClick={onStart}
                        disabled={isRunning}
                        className={`ui-btn h-8 px-3 border ${
                            !isRunning
                                ? 'ui-btn-primary'
                                : 'bg-surface-card border-line text-ink-faint cursor-not-allowed'
                        }`}
                        title={t('console.start')}
                        data-tip-placement="top"
                    >
                        <Play size={12} fill={!isRunning ? 'currentColor' : 'none'} />
                        {t('console.startShort')}
                    </button>

                    <div className="w-px h-5 bg-surface-active/40 mx-1" />

                    {/* Utilities: their icons are self-explanatory, so they stay quiet. */}
                    <button
                        onClick={onOpenCmd}
                        className="ui-icon-btn"
                        title={t('console.openTerminal')}
                        data-tip-placement="top"
                        aria-label={t('console.openTerminal')}
                    >
                        <Terminal size={15} />
                    </button>

                    <button
                        onClick={() => setShowClearConfirm(true)}
                        disabled={!logs.length}
                        className="ui-icon-btn"
                        title={t('console.clearTip')}
                        data-tip-placement="top"
                        aria-label={t('console.clear')}
                    >
                        <Trash2 size={15} />
                    </button>
                </div>
            </div>

            {/* Port strip: one slim line, no extra scroll pressure on the page. */}
            {portState && (
                <div className="h-9 shrink-0 border-b border-line-faint bg-surface-inset/60 px-6 flex items-center gap-3 text-xs text-ink-muted overflow-hidden">
                    <span className="flex items-center gap-1.5 shrink-0">
                        <Network
                            size={13}
                            className={portState.inUse ? 'text-statusDanger' : 'text-brandInk'}
                        />
                        {t('console.portLabel')} {portState.port}
                        <span className={portState.inUse ? 'text-statusDanger' : ''}>
                            {portState.inUse ? t('console.portBusy') : t('console.portFree')}
                        </span>
                    </span>
                    {portState.inUse &&
                        portState.owners.map((owner) => (
                            <span
                                key={owner.pid}
                                className="flex items-center gap-1.5 rounded-full border border-line bg-surface-card px-2 py-0.5 shrink-0"
                            >
                                {owner.name}
                                <span className="text-ink-faint">({owner.pid})</span>
                                <button
                                    onClick={() => killOwner(owner)}
                                    className={`px-1 rounded font-medium ${pendingKill === owner.pid ? 'text-statusDanger' : 'text-brandInk hover:text-statusDanger'}`}
                                    title={
                                        pendingKill === owner.pid
                                            ? t('console.portKillConfirm')
                                            : t('console.portKill')
                                    }
                                    data-tip-placement="top"
                                >
                                    {pendingKill === owner.pid
                                        ? t('console.portKillConfirm')
                                        : t('console.portKill')}
                                </button>
                            </span>
                        ))}
                    <button
                        onClick={() => void refreshPort()}
                        className="ui-icon-btn ml-auto shrink-0"
                        title={t('console.portRefresh')}
                        data-tip-placement="top"
                        aria-label={t('console.portRefresh')}
                        disabled={probingPort}
                    >
                        <RefreshCw size={13} className={probingPort ? 'animate-spin' : ''} />
                    </button>
                </div>
            )}

            {/* Logs Area — windowed: only rows near the viewport mount, spacers hold the rest */}
            <div
                ref={scrollRef}
                onScroll={handleScroll}
                className="flex-1 px-4 pt-4 pb-6 overflow-y-auto scrollbar-default font-mono text-sm"
            >
                {logs.length === 0 && (
                    <div className="text-ink-muted italic select-none mt-4 text-center">
                        {t('console.empty')}
                    </div>
                )}
                {win.padTop > 0 && <div style={{ height: win.padTop }} />}
                {logs.slice(win.start, win.end).map((log) => (
                    <LogRow key={log.id} log={log} register={register} />
                ))}
                {win.padBottom > 0 && <div style={{ height: win.padBottom }} />}
                <div ref={logsEndRef} />
            </div>

            {/* New output pill */}
            {!autoScroll && hiddenCount > 0 && (
                <button
                    onClick={jumpToLatest}
                    className="glass-panel absolute bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1.5 rounded-full border border-line-strong px-3 py-1.5 text-xs text-ink animate-fade-up hover:bg-wash transition-colors"
                >
                    <ArrowDown size={13} />
                    {t('console.newLogs', { count: hiddenCount })}
                </button>
            )}

            {/* Export confirmation dialog */}
            {showExport && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-backdrop-in"
                    onClick={() => !exporting && !bundling && setShowExport(false)}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label={t('console.exportTitle')}
                        className="w-[460px] rounded-xl border border-line bg-surface-card shadow-2xl animate-modal-in"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="flex items-center justify-between px-5 py-3 border-b border-line">
                            <div className="flex items-center gap-2 text-ink-bright font-semibold">
                                <Download size={16} className="text-blue-500" />
                                {t('console.exportTitle')}
                            </div>
                            <button
                                onClick={() => !exporting && !bundling && setShowExport(false)}
                                className="text-ink-faint hover:text-ink-soft transition-colors"
                                title={t('common.cancel')}
                                data-tip-placement="top"
                                aria-label={t('common.cancel')}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <div className="px-5 py-4 space-y-3 text-sm">
                            <p className="text-ink-soft">{t('console.exportDesc', { count: logs.length })}</p>
                            {/* Two outputs from one entry point: the raw text, or a full report. */}
                            <div className="space-y-2">
                                <div className="rounded-lg border border-line bg-surface-inset px-3.5 py-2.5">
                                    <div className="text-[13px] font-medium text-ink">
                                        {t('console.bundleZipTitle')}
                                    </div>
                                    <div className="mt-0.5 text-xs text-ink-muted leading-relaxed">
                                        {t('console.bundleZipDesc')}
                                    </div>
                                </div>
                            </div>
                            <p className="text-ink-faint text-xs leading-relaxed">
                                {t('console.exportPathHint')}
                            </p>
                        </div>

                        <div className="flex items-center gap-2 px-5 py-3 border-t border-line">
                            <button
                                onClick={() => setShowExport(false)}
                                disabled={exporting || bundling}
                                className="ui-btn-ghost px-3 py-1.5"
                            >
                                {t('common.cancel')}
                            </button>
                            <div className="flex-1" />
                            <button
                                onClick={handleExport}
                                disabled={exporting || bundling}
                                className="ui-btn-secondary px-4 py-1.5"
                            >
                                {exporting ? t('console.exporting') : t('console.exportConfirm')}
                            </button>
                            <button
                                onClick={handleBundle}
                                disabled={exporting || bundling}
                                autoFocus
                                className="ui-btn-primary px-4 py-1.5"
                            >
                                {bundling ? (
                                    <Loader2 size={13} className="animate-spin" />
                                ) : (
                                    <FileArchive size={13} />
                                )}
                                {bundling ? t('console.bundling') : t('console.bundleConfirm')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Clear confirmation dialog */}
            {showClearConfirm && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-backdrop-in"
                    onClick={() => setShowClearConfirm(false)}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label={t('console.clearTitle')}
                        className="w-[400px] rounded-xl border border-line bg-surface-card shadow-2xl animate-modal-in"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="flex items-center justify-between px-5 py-3 border-b border-line">
                            <div className="flex items-center gap-2 text-ink-bright font-semibold">
                                <Trash2 size={16} className="text-red-400" />
                                {t('console.clearTitle')}
                            </div>
                            <button
                                onClick={() => setShowClearConfirm(false)}
                                className="text-ink-faint hover:text-ink-soft transition-colors"
                                aria-label={t('common.cancel')}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <div className="px-5 py-4 space-y-2 text-sm">
                            <p className="text-ink-soft">{t('console.clearDesc', { count: logs.length })}</p>
                            <p className="text-ink-faint text-xs">{t('console.clearUndoHint')}</p>
                        </div>

                        <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">
                            <button
                                onClick={() => setShowClearConfirm(false)}
                                className="ui-btn-secondary px-4 py-1.5"
                            >
                                {t('common.cancel')}
                            </button>
                            <button onClick={confirmClear} autoFocus className="ui-btn-danger px-4 py-1.5">
                                {t('console.clearConfirm')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

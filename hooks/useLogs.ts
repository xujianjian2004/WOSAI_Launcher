import { useCallback, useEffect, useRef, useState } from 'react';
import type { LogEntry } from '../types';

export type LogTone = 'info' | 'error' | 'system';

export interface LogBatchEntry {
    message: string;
    type: LogTone;
    ts?: number;
}

export type AddLog = (message: string, type?: LogTone) => void;

const MAX_LOGS = 5000;
const UNDO_CLEAR_MS = 2000;

/**
 * Console log buffer: batches from the main process coalesce into one state
 * update, the buffer stays bounded, and clearing is undoable for a short while.
 */
export function useLogs() {
    const [logs, setLogs] = useState<LogEntry[]>([]);

    // Monotonic ids: Date.now() collides inside a burst (duplicate React keys).
    const logSeq = useRef(0);
    const addLogEntries = useCallback((entries: LogBatchEntry[]) => {
        if (!entries.length) return;
        // Allocate ids outside the updater so the state updater stays pure
        // (StrictMode double-invokes updaters and would otherwise skip id numbers).
        const mapped = entries.map((e) => ({
            id: ++logSeq.current,
            timestamp: new Date(e.ts || Date.now()).toLocaleTimeString('zh-CN', { hour12: false }),
            message: e.message,
            type: e.type
        }));
        setLogs((prev) => {
            const next = prev.concat(mapped);
            // Keep the buffer bounded so a long session cannot freeze the renderer.
            return next.length > MAX_LOGS ? next.slice(next.length - MAX_LOGS) : next;
        });
    }, []);

    const addLog = useCallback<AddLog>(
        (message, type = 'info') => {
            addLogEntries([{ message, type }]);
        },
        [addLogEntries]
    );

    // Clearing the console is recoverable: the previous buffer stays around
    // for a short while so the user can undo a mis-click.
    const [clearedSnapshot, setClearedSnapshot] = useState<LogEntry[] | null>(null);

    const handleClearLogs = useCallback(() => {
        setClearedSnapshot((prev) => prev ?? logs);
        setLogs([]);
    }, [logs]);

    const handleUndoClear = useCallback(() => {
        // Never call setLogs inside another state updater (React requires pure updaters).
        if (clearedSnapshot) {
            setLogs(clearedSnapshot);
            setClearedSnapshot(null);
        }
    }, [clearedSnapshot]);

    useEffect(() => {
        if (!clearedSnapshot) return;
        const timer = window.setTimeout(() => setClearedSnapshot(null), UNDO_CLEAR_MS);
        return () => window.clearTimeout(timer);
    }, [clearedSnapshot]);

    return { logs, addLogEntries, addLog, clearedSnapshot, handleClearLogs, handleUndoClear };
}

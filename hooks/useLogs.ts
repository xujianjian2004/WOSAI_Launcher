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
const UNDO_CLEAR_MS = 8000;

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n));

// toLocaleTimeString performs an ICU locale lookup per log line (~30us/entry),
// which saturates the renderer during ComfyUI startup log bursts. Numeric
// formatting keeps the exact zh-CN 24-hour HH:mm:ss output at ~0.08us.
export const formatLogTime = (ts: number): string => {
    const d = new Date(ts);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
};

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
            timestamp: formatLogTime(e.ts || Date.now()),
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
        // Keep log lines that arrived during the undo window instead of discarding them.
        if (clearedSnapshot) {
            setLogs((current) => {
                const restored = current.length ? [...clearedSnapshot, ...current] : clearedSnapshot;
                return restored.length > MAX_LOGS ? restored.slice(restored.length - MAX_LOGS) : restored;
            });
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

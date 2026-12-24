import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Ban, Copy, Loader2, X } from 'lucide-react';
import { useTranslation } from '../i18n';

export interface LogLine {
    id: number;
    text: string;
    tone: 'info' | 'ok' | 'error';
}

const MAX_LOG_LINES = 500;

function lineTone(text: string): LogLine['tone'] {
    if (/error|failed|traceback|could not|no matching distribution/i.test(text)) return 'error';
    if (/successfully installed|requirement already satisfied|no broken requirements/i.test(text))
        return 'ok';
    return 'info';
}

/** Bounded task-log buffer with monotonic ids (lines arrive in bursts). */
export function useEnvLog() {
    const [logs, setLogs] = useState<LogLine[]>([]);
    const logSeq = useRef(0);

    const appendLog = useCallback((text: string, tone?: LogLine['tone']) => {
        const line = String(text || '').trim();
        if (!line) return;
        logSeq.current += 1;
        setLogs((previous) =>
            [...previous, { id: logSeq.current, text: line, tone: tone || lineTone(line) }].slice(
                -MAX_LOG_LINES
            )
        );
    }, []);

    const clearLogs = useCallback(() => setLogs([]), []);

    return { logs, appendLog, clearLogs };
}

/** Streaming output panel of the running env task, pinned to the newest line. */
export const EnvTaskLog: React.FC<{
    logs: LogLine[];
    task: { label: string } | null;
    onCancel: () => void;
    onClear: () => void;
}> = ({ logs, task, onCancel, onClear }) => {
    const { t } = useTranslation();
    const logRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
    }, [logs]);

    return (
        <div className="mt-3 shrink-0 rounded-xl border border-line bg-surface-card">
            <div className="flex items-center gap-2 border-b border-line/70 px-4 py-2">
                <span className="text-xs font-semibold text-ink">{t('environment.taskLog')}</span>
                <span className="flex items-center gap-1.5 text-[11px] text-ink-faint">
                    {task ? (
                        <>
                            <Loader2 size={11} className="animate-spin" /> {task.label}
                        </>
                    ) : (
                        t('environment.taskIdle')
                    )}
                </span>
                <div className="ml-auto flex items-center gap-1.5">
                    {task && (
                        <button
                            onClick={onCancel}
                            className="ui-btn-ghost px-2 py-1 text-[11px] text-statusDanger"
                        >
                            <Ban size={12} /> {t('environment.cancel')}
                        </button>
                    )}
                    <button
                        onClick={() =>
                            navigator.clipboard.writeText(logs.map((line) => line.text).join('\n'))
                        }
                        disabled={!logs.length}
                        className="ui-btn-ghost px-2 py-1 text-[11px]"
                    >
                        <Copy size={12} /> {t('environment.copy')}
                    </button>
                    <button
                        onClick={onClear}
                        disabled={!logs.length}
                        className="ui-btn-ghost px-2 py-1 text-[11px]"
                    >
                        <X size={12} /> {t('environment.clearLog')}
                    </button>
                </div>
            </div>
            <div
                ref={logRef}
                className="task-log overflow-y-auto scrollbar-default px-4 py-2 font-mono text-[11px] leading-5"
            >
                {logs.length === 0 ? (
                    <div className="text-ink-faint">{t('environment.logEmpty')}</div>
                ) : (
                    logs.map((line) => (
                        <div
                            key={line.id}
                            className={`break-all ${line.tone === 'error' ? 'text-statusDanger' : line.tone === 'ok' ? 'text-statusSuccess' : 'text-ink-muted'}`}
                        >
                            {line.text}
                        </div>
                    ))
                )}
            </div>
        </div>
    );
};

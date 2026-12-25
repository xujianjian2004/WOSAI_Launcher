import React from 'react';
import { FileText, FolderOpen, X } from 'lucide-react';
import { useTranslation } from '../i18n';
import { BackupHistoryItem } from '../types';
import { bytes, formatTime } from './BackupFormat';

interface BackupLogPanelProps {
    logTab: 'log' | 'history';
    setLogTab: React.Dispatch<React.SetStateAction<'log' | 'history'>>;
    logs: string[];
    setLogs: React.Dispatch<React.SetStateAction<string[]>>;
    history: BackupHistoryItem[];
    setHistory: React.Dispatch<React.SetStateAction<BackupHistoryItem[]>>;
    logRef: React.RefObject<HTMLDivElement | null>;
}

/** Live task log and past run history. */
export const BackupLogPanel: React.FC<BackupLogPanelProps> = ({
    logTab,
    setLogTab,
    logs,
    setLogs,
    history,
    setHistory,
    logRef
}) => {
    const { t } = useTranslation();
    return (
        <>
            {/* Log / history */}
            <div className="mt-3 flex min-h-0 flex-1 flex-col rounded-xl border border-line bg-surface-card">
                <div className="flex items-center gap-2 border-b border-line/70 px-4 py-2">
                    <FileText size={13} className="text-ink-faint" />
                    <button
                        onClick={() => setLogTab('log')}
                        className={`text-xs font-semibold transition-colors ${logTab === 'log' ? 'text-ink-bright' : 'text-ink-faint hover:text-ink-soft'}`}
                    >
                        {t('backup.logTitle')}
                    </button>
                    <button
                        onClick={() => setLogTab('history')}
                        className={`text-xs font-semibold transition-colors ${logTab === 'history' ? 'text-ink-bright' : 'text-ink-faint hover:text-ink-soft'}`}
                    >
                        {t('backup.historyTitle')}
                        {history.length ? ` (${history.length})` : ''}
                    </button>
                    <span className="text-[11px] text-ink-faint">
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
                                <button
                                    onClick={() => setLogs([])}
                                    disabled={!logs.length}
                                    className="ui-btn-ghost px-2 py-1 text-[11px]"
                                >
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
                    <div
                        ref={logRef}
                        className="flex-1 overflow-y-auto scrollbar-default px-4 py-2 font-mono text-[11px] leading-5"
                    >
                        {logs.length === 0 ? (
                            <div className="text-ink-faint">{t('backup.logEmpty')}</div>
                        ) : (
                            logs.map((line, index) => (
                                <div
                                    key={index}
                                    className={`break-all ${/error|failed|拒绝访问/i.test(line) ? 'text-statusDanger' : 'text-ink-muted'}`}
                                >
                                    {line}
                                </div>
                            ))
                        )}
                    </div>
                ) : (
                    <div className="flex-1 overflow-y-auto scrollbar-default">
                        {history.length === 0 ? (
                            <div className="px-4 py-3 text-[11px] text-ink-faint">
                                {t('backup.historyEmpty')}
                            </div>
                        ) : (
                            history.map((item, index) => (
                                <div
                                    key={`${item.at}-${index}`}
                                    className="flex items-center gap-3 border-b border-line/60 px-4 py-2 text-[11px] last:border-b-0"
                                >
                                    <span className="w-[132px] shrink-0 tabular-nums text-ink-muted">
                                        {formatTime(item.at)}
                                    </span>
                                    <span className="w-[68px] shrink-0 text-ink-soft">
                                        {t(
                                            `backup.mode${item.mode === 'backup' ? 'Backup' : item.mode === 'restore' ? 'Restore' : 'Migrate'}`
                                        )}
                                    </span>
                                    <span
                                        className="min-w-0 flex-1 truncate tabular-nums text-ink-faint"
                                        title={item.target}
                                    >
                                        {item.target}
                                    </span>
                                    <span className="shrink-0 tabular-nums text-ink-muted">
                                        {bytes(item.bytes)}
                                    </span>
                                    <span className="w-[52px] shrink-0 text-right tabular-nums text-ink-faint">
                                        {item.seconds}s
                                    </span>
                                    <button
                                        onClick={() => window.electronAPI.revealPath(item.target)}
                                        className="ui-btn-ghost shrink-0 px-2 py-0.5 text-[11px]"
                                        title={t('backup.historyOpen')}
                                        data-tip-placement="top"
                                    >
                                        <FolderOpen size={12} />
                                    </button>
                                </div>
                            ))
                        )}
                    </div>
                )}
            </div>
        </>
    );
};

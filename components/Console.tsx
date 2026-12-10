import React, { useEffect, useRef, useState } from 'react';
import { Terminal, Trash2, Play, Square, Download, X, ArrowDown } from 'lucide-react';
import { LogEntry, AppStatus } from '../types';
import { useTranslation } from '../i18n';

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
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [hiddenCount, setHiddenCount] = useState(0);

  // Follow new output, but never fight the user: once they scroll up the
  // viewport stays put and a "new logs" pill offers to jump back.
  useEffect(() => {
    if (autoScroll) {
      logsEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    } else if (logs.length) {
      setHiddenCount(count => count + 1);
    }
  }, [logs, autoScroll]);

  const handleScroll = () => {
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
        if (exporting) return;
        setShowExport(false);
        setShowClearConfirm(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showExport, showClearConfirm, exporting]);

  const isRunning = status === AppStatus.RUNNING || status === AppStatus.STARTING;

  const buildLogContent = () => logs
    .map(log => `[${log.timestamp}] [${log.type.toUpperCase()}] ${log.message}`)
    .join('\n');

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
          >
            <Download size={13} />
            {t('console.export')}
          </button>

          <button
            onClick={onStop}
            disabled={!isRunning}
            className={`ui-btn h-8 px-3 border ${isRunning
              ? 'ui-btn-danger'
              : 'bg-surface-card border-line text-ink-faint cursor-not-allowed'
              }`}
            title={t('console.stop')}
          >
            <Square size={12} fill={isRunning ? 'currentColor' : 'none'} />
            {t('console.stopShort')}
          </button>

          <button
            onClick={onStart}
            disabled={isRunning}
            className={`ui-btn h-8 px-3 border ${!isRunning
              ? 'ui-btn-primary'
              : 'bg-surface-card border-line text-ink-faint cursor-not-allowed'
              }`}
            title={t('console.start')}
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
            aria-label={t('console.openTerminal')}
          >
            <Terminal size={15} />
          </button>

          <button
            onClick={() => setShowClearConfirm(true)}
            disabled={!logs.length}
            className="ui-icon-btn"
            title={t('console.clearTip')}
            aria-label={t('console.clear')}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>

      {/* Logs Area */}
      <div ref={scrollRef} onScroll={handleScroll} className="flex-1 p-4 overflow-y-auto scrollbar-default font-mono text-sm space-y-1">
        {logs.length === 0 && (
          <div className="text-ink-muted italic select-none mt-4 text-center">{t('console.empty')}</div>
        )}
        {logs.map((log) => (
          <div key={log.id} className="break-all flex gap-2 hover:bg-wash p-0.5 rounded">
            <span className="text-ink-muted select-none shrink-0">[{log.timestamp}]</span>
            <span className={`${log.type === 'error' ? 'text-statusDanger' :
              log.type === 'system' ? 'text-brandInk font-bold' : 'text-ink-soft'
              }`}>
              {log.message}
            </span>
          </div>
        ))}
        <div ref={logsEndRef} />
      </div>

      {/* New output pill */}
      {!autoScroll && hiddenCount > 0 && (
        <button
          onClick={jumpToLatest}
          className="absolute bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1.5 rounded-full border border-line-strong bg-surface-card/90 backdrop-blur-md px-3 py-1.5 text-xs text-ink shadow-lg animate-fade-up hover:bg-wash transition-colors"
        >
          <ArrowDown size={13} />
          {t('console.newLogs', { count: hiddenCount })}
        </button>
      )}

      {/* Export confirmation dialog */}
      {showExport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-backdrop-in"
          onClick={() => !exporting && setShowExport(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('console.exportTitle')}
            className="w-[440px] rounded-xl border border-line bg-surface-card shadow-2xl animate-modal-in"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3 border-b border-line">
              <div className="flex items-center gap-2 text-ink-bright font-semibold">
                <Download size={16} className="text-blue-500" />
                {t('console.exportTitle')}
              </div>
              <button
                onClick={() => !exporting && setShowExport(false)}
                className="text-ink-faint hover:text-ink-soft transition-colors"
                title={t('common.cancel')}
                aria-label={t('common.cancel')}
              >
                <X size={16} />
              </button>
            </div>

            <div className="px-5 py-4 space-y-2 text-sm">
              <p className="text-ink-soft">{t('console.exportDesc', { count: logs.length })}</p>
              <p className="text-ink-faint text-xs leading-relaxed">{t('console.exportPathHint')}</p>
            </div>

            <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">
              <button
                onClick={() => setShowExport(false)}
                disabled={exporting}
                className="ui-btn-secondary px-4 py-1.5"
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={handleExport}
                disabled={exporting}
                autoFocus
                className="ui-btn-primary px-4 py-1.5"
              >
                {exporting ? t('console.exporting') : t('console.exportConfirm')}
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
            onClick={event => event.stopPropagation()}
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
              <button onClick={() => setShowClearConfirm(false)} className="ui-btn-secondary px-4 py-1.5">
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

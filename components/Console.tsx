import React, { useEffect, useRef, useState } from 'react';
import { Terminal, Trash2, Play, Square, Download, X, Undo2, ArrowDown } from 'lucide-react';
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
    <div className="h-full flex flex-col gap-4 px-6 pb-6 pt-4">
      {/* Header */}
      <div className="h-14 flex shrink-0 items-center justify-between">
        <div className="on-shell flex items-center gap-2 font-semibold">
          <Terminal size={18} />
          {t('console.title')}
        </div>

        <div className="flex items-center gap-2">
          {/* Export Logs */}
          <button
            onClick={() => setShowExport(true)}
            disabled={!logs.length}
            className={`ui-btn-secondary h-8 px-3 ${logs.length ? '' : 'opacity-45 cursor-not-allowed'}`}
            title={t('console.exportTip')}
          >
            <Download size={13} />
            {t('console.export')}
          </button>

          {/* Terminal */}
          <button
            onClick={onOpenCmd}
            className="ui-btn-secondary h-8 px-3"
            title={t('console.openTerminal')}
          >
            <Terminal size={13} />
            {t('console.openTerminal')}
          </button>

          {/* Stop */}
          <button
            onClick={onStop}
            disabled={!isRunning}
            className={`ui-btn h-8 px-3 border ${isRunning
              ? 'bg-red-600 border-red-600 text-white hover:bg-red-500 hover:border-red-500'
              : 'bg-gray-800 border-gray-700 text-gray-500 cursor-not-allowed'
              }`}
            title={t('console.stop')}
          >
            <Square size={12} fill={isRunning ? 'currentColor' : 'none'} />
            {t('console.stopShort')}
          </button>

          {/* Start */}
          <button
            onClick={onStart}
            disabled={isRunning}
            className={`ui-btn h-8 px-3 border ${!isRunning
              ? 'bg-green-600 border-green-600 text-white hover:bg-green-500 hover:border-green-500'
              : 'bg-gray-800 border-gray-700 text-gray-500 cursor-not-allowed'
              }`}
            title={t('console.start')}
          >
            <Play size={12} fill={!isRunning ? 'currentColor' : 'none'} />
            {t('console.startShort')}
          </button>

          <div className="mx-1 h-5 w-px on-shell-rule opacity-60" />

          {/* Clear Logs */}
          <button
            onClick={() => setShowClearConfirm(true)}
            disabled={!logs.length}
            className="ui-btn-secondary h-8 px-3"
            title={t('console.clearTip')}
          >
            <Trash2 size={13} />
            {t('console.clear')}
          </button>
        </div>
      </div>

      {/* Logs Area */}
      <div ref={scrollRef} onScroll={handleScroll} className="ui-sheet flex-1 overflow-y-auto rounded-xl border border-gray-700 bg-gray-800 p-4 font-mono text-sm space-y-1 scrollbar-default">
        {logs.length === 0 && (
          <div className="text-gray-400 italic select-none mt-4 text-center">{t('console.empty')}</div>
        )}
        {logs.map((log) => (
          <div key={log.id} className="break-all flex gap-2 hover:bg-wash p-0.5 rounded">
            <span className="text-gray-400 select-none shrink-0">[{log.timestamp}]</span>
            <span className={`${log.type === 'error' ? 'text-statusDanger' :
              log.type === 'system' ? 'text-brandInk font-bold' : 'text-gray-300'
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
          className="absolute bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1.5 rounded-full border border-gray-600 bg-gray-800 px-3 py-1.5 text-xs text-gray-200 shadow-lg animate-fade-up hover:bg-wash transition-colors"
        >
          <ArrowDown size={13} />
          {t('console.newLogs', { count: hiddenCount })}
        </button>
      )}

      {/* Export confirmation dialog */}
      {showExport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 animate-backdrop-in"
          onClick={() => !exporting && setShowExport(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('console.exportTitle')}
            className="w-[440px] rounded-lg border border-gray-700 bg-gray-800 shadow-xl animate-modal-in"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3 border-b border-gray-700">
              <div className="flex items-center gap-2 text-gray-100 font-semibold">
                <Download size={16} className="text-blue-500" />
                {t('console.exportTitle')}
              </div>
              <button
                onClick={() => !exporting && setShowExport(false)}
                className="text-gray-500 hover:text-gray-300 transition-colors"
                title={t('common.cancel')}
                aria-label={t('common.cancel')}
              >
                <X size={16} />
              </button>
            </div>

            <div className="px-5 py-4 space-y-2 text-sm">
              <p className="text-gray-300">{t('console.exportDesc', { count: logs.length })}</p>
              <p className="text-gray-500 text-xs leading-relaxed">{t('console.exportPathHint')}</p>
            </div>

            <div className="flex justify-end gap-2 px-5 py-3 border-t border-gray-700">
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 animate-backdrop-in"
          onClick={() => setShowClearConfirm(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('console.clearTitle')}
            className="w-[400px] rounded-lg border border-gray-700 bg-gray-800 shadow-xl animate-modal-in"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3 border-b border-gray-700">
              <div className="flex items-center gap-2 text-gray-100 font-semibold">
                <Trash2 size={16} className="text-red-400" />
                {t('console.clearTitle')}
              </div>
              <button
                onClick={() => setShowClearConfirm(false)}
                className="text-gray-500 hover:text-gray-300 transition-colors"
                aria-label={t('common.cancel')}
              >
                <X size={16} />
              </button>
            </div>

            <div className="px-5 py-4 space-y-2 text-sm">
              <p className="text-gray-300">{t('console.clearDesc', { count: logs.length })}</p>
              <p className="text-gray-500 text-xs">{t('console.clearUndoHint')}</p>
            </div>

            <div className="flex justify-end gap-2 px-5 py-3 border-t border-gray-700">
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

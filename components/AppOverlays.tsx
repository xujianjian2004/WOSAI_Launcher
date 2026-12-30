import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, Undo2, X } from 'lucide-react';
import { useTranslation } from '../i18n';
import { useEscapeKey } from '../hooks/useEscapeKey';
import type { AppSettings, LogEntry, Notice } from '../types';
import { FEEDBACK_TTL_MS, type BackgroundTaskState } from '../services/backgroundTasks';
import { BackgroundDock } from './BackgroundDock';
import { SetupWizard } from './SetupWizard';
import { TooltipLayer } from './TooltipLayer';

// Background feedback dismisses itself; the visible countdown makes that
// predictable instead of surprising.
const NOTICE_SECONDS = FEEDBACK_TTL_MS / 1000;

const NoticeToast: React.FC<{ notice: Notice; onDismiss: () => void }> = ({ notice, onDismiss }) => {
    const { t } = useTranslation();
    const [noticeSeconds, setNoticeSeconds] = useState(NOTICE_SECONDS);

    useEffect(() => {
        setNoticeSeconds(NOTICE_SECONDS);
        const deadline = Date.now() + NOTICE_SECONDS * 1000;
        let timer = 0;
        const tick = () => {
            const remaining = deadline - Date.now();
            const left = Math.max(0, Math.ceil(remaining / 1000));
            setNoticeSeconds(left);
            if (left === 0) {
                onDismiss();
                return;
            }
            // Wake only on the next whole-second boundary instead of polling 5x/s.
            timer = window.setTimeout(tick, ((remaining - 1) % 1000) + 1);
        };
        timer = window.setTimeout(tick, ((NOTICE_SECONDS * 1000 - 1) % 1000) + 1);
        return () => window.clearTimeout(timer);
        // A new toast replaces the old one; the countdown restarts for it only.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [notice]);

    return (
        <div className="pointer-events-auto animate-fade-up">
            <div
                className={`glass-panel flex items-start gap-2 rounded-lg border px-4 py-2 text-sm ${
                    notice.tone === 'error'
                        ? 'border-red-600/40 text-red-300'
                        : notice.tone === 'success'
                          ? 'border-green-600/40 text-green-300'
                          : 'border-line text-ink'
                }`}
            >
                {notice.tone === 'error' ? (
                    <AlertCircle size={15} className="mt-0.5 shrink-0" />
                ) : notice.tone === 'success' ? (
                    <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
                ) : (
                    <Info size={15} className="mt-0.5 shrink-0" />
                )}
                <span className="max-w-[420px] break-words leading-5" title={notice.text}>
                    {notice.text}
                </span>
                <span className="ml-1 shrink-0 pt-px text-[11px] tabular-nums text-ink-faint">
                    {noticeSeconds}s
                </span>
                <button
                    onClick={onDismiss}
                    className="shrink-0 text-ink-faint hover:text-ink-soft transition-colors"
                    aria-label={t('common.cancel')}
                >
                    <X size={14} />
                </button>
            </div>
            <div className="mt-1 h-0.5 overflow-hidden rounded-full bg-surface-hover/60">
                <div
                    className={`h-full origin-left transition-[width] duration-200 ease-linear ${
                        notice.tone === 'error'
                            ? 'bg-red-500/70'
                            : notice.tone === 'success'
                              ? 'bg-green-500/70'
                              : 'bg-gray-400/70'
                    }`}
                    style={{ width: `${(noticeSeconds / NOTICE_SECONDS) * 100}%` }}
                />
            </div>
        </div>
    );
};

export interface AppOverlaysProps {
    crashed: boolean;
    onRestart: () => void;
    onViewLogs: () => void;
    clearedSnapshot: LogEntry[] | null;
    onUndoClear: () => void;
    notice: Notice | null;
    onDismissNotice: () => void;
    closeDialog: boolean;
    closeRemember: boolean;
    onCloseRememberChange: (remember: boolean) => void;
    onDismissCloseDialog: () => void;
    onChooseCloseAction: (action: 'quit' | 'tray' | 'cancel') => void;
    bg: BackgroundTaskState;
    onDismissTask: (id: string) => void;
    onNavigate: (tab: string) => void;
    showWizard: boolean;
    settings: AppSettings;
    onCloseWizard: () => void;
    onInstalled: () => void;
}

/**
 * Everything that floats above the shell: crash recovery banner, undo-clear
 * bar, self-dismissing toast, close confirmation, background task dock, the
 * install wizard and the custom tooltip layer.
 */
export const AppOverlays: React.FC<AppOverlaysProps> = ({
    crashed,
    onRestart,
    onViewLogs,
    clearedSnapshot,
    onUndoClear,
    notice,
    onDismissNotice,
    closeDialog,
    closeRemember,
    onCloseRememberChange,
    onDismissCloseDialog,
    onChooseCloseAction,
    bg,
    onDismissTask,
    onNavigate,
    showWizard,
    settings,
    onCloseWizard,
    onInstalled
}) => {
    const { t } = useTranslation();
    useEscapeKey(closeDialog, onDismissCloseDialog);
    return (
        <>
            {/* Crash notice: the launcher is exactly the tool users reach for after
          a crash, so offer the next action instead of silently going idle. */}
            {crashed && (
                <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-50 animate-fade-up">
                    <div className="glass-panel flex items-center gap-3 rounded-lg border border-red-600/40 px-4 py-3">
                        <AlertCircle size={18} className="text-red-400" />
                        <span className="text-sm text-ink">{t('app.comfyCrashed')}</span>
                        <button onClick={onRestart} className="ui-btn-primary px-3 py-1.5">
                            {t('app.restart')}
                        </button>
                        <button onClick={onViewLogs} className="ui-btn-ghost px-3 py-1.5">
                            {t('app.viewLogs')}
                        </button>
                    </div>
                </div>
            )}

            {/* Undo for the destructive "clear console" action. Centred over the
                console canvas (the rail is 88px wide), not the whole window. */}
            {clearedSnapshot && (
                <div className="pointer-events-none absolute bottom-6 left-[88px] right-0 z-50 flex justify-center animate-fade-up">
                    <div className="glass-panel pointer-events-auto flex items-center gap-3 rounded-lg border border-line px-4 py-2.5">
                        <span className="text-sm text-ink-soft">{t('console.cleared')}</span>
                        <button onClick={onUndoClear} className="ui-btn-secondary px-3 py-1.5">
                            <Undo2 size={13} />
                            {t('common.undo')}
                        </button>
                    </div>
                </div>
            )}

            {/* Bottom-right feedback stack: transient notices and the background
                task dock share one bottom-anchored column so they never collide. */}
            <div className="pointer-events-none absolute bottom-6 right-6 z-50 flex flex-col items-end gap-2">
                {notice && <NoticeToast notice={notice} onDismiss={onDismissNotice} />}
                {!showWizard && bg.tasks.length > 0 && (
                    <BackgroundDock tasks={bg.tasks} onNavigate={onNavigate} onDismiss={onDismissTask} />
                )}
            </div>

            {/* Close prompt: quit, park in the tray, or cancel; optionally remembered. */}
            {closeDialog && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-backdrop-in"
                    onClick={onDismissCloseDialog}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label={t('app.closeTitle')}
                        className="w-[460px] rounded-xl border border-line bg-surface-card shadow-2xl animate-modal-in"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="px-5 pt-4">
                            <div className="text-base font-semibold text-ink">{t('app.closeTitle')}</div>
                            <div className="mt-1 text-sm text-ink-muted">{t('app.closeHint')}</div>
                        </div>
                        <div className="px-5 py-4">
                            <label className="flex cursor-pointer select-none items-center gap-2 text-sm text-ink-soft">
                                <input
                                    type="checkbox"
                                    checked={closeRemember}
                                    onChange={(event) => onCloseRememberChange(event.target.checked)}
                                    className="ui-checkbox"
                                />
                                {t('app.closeRemember')}
                            </label>
                        </div>
                        <div className="flex items-center gap-2 px-5 pb-5">
                            <button
                                autoFocus
                                onClick={() => onChooseCloseAction('quit')}
                                className="ui-btn-primary flex-1 px-4 py-2"
                            >
                                {t('app.closeQuit')}
                            </button>
                            <button
                                onClick={() => onChooseCloseAction('tray')}
                                className="ui-btn-secondary flex-1 px-4 py-2"
                            >
                                {t('app.closeTray')}
                            </button>
                            <button
                                onClick={() => onChooseCloseAction('cancel')}
                                className="ui-btn-secondary flex-1 px-4 py-2"
                            >
                                {t('common.cancel')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ComfyUI from-scratch install wizard. */}
            {showWizard && (
                <SetupWizard settings={settings} onClose={onCloseWizard} onInstalled={onInstalled} />
            )}

            {/* Replaces every native title tooltip; see components/TooltipLayer.tsx. */}
            <TooltipLayer />
        </>
    );
};

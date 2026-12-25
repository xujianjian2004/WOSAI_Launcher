import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Archive, Boxes, Check, Download, Expand, Loader2, Package, Puzzle, X } from 'lucide-react';
import { useTranslation, type Language } from '../i18n';
import type { FloatWindowComfyStatus, FloatWindowTask } from '../types';
import { DEFAULT_THEME_ID, themeById, workspaceTokens, type ThemeId } from '../services/theme';
import { dragStyle, noDragStyle } from './AppChrome';

const KIND_ICON: Record<string, typeof Download> = {
    install: Download,
    package: Package,
    env: Boxes,
    backup: Archive,
    extension: Puzzle
};

const PHASE_LABEL: Record<string, string> = {
    running: 'dashboard.running',
    starting: 'dashboard.starting',
    stopping: 'dashboard.stopping',
    crashed: 'window.floatCrashed',
    stopped: 'dashboard.stopped'
};

function readInitialTheme(): ThemeId {
    try {
        const saved = localStorage.getItem('launcher_theme_id');
        const found = saved ? themeById(saved as ThemeId) : null;
        return found ? found.id : DEFAULT_THEME_ID;
    } catch (_error) {
        return DEFAULT_THEME_ID;
    }
}

function statusTone(phase: string): string {
    if (phase === 'running') return 'bg-green-500';
    if (phase === 'starting' || phase === 'stopping') return 'bg-yellow-400';
    if (phase === 'crashed') return 'bg-red-500';
    return 'bg-ink-faint';
}

/**
 * The desktop always-on-top task/status panel. Loaded by index.tsx when the
 * window URL carries ?float=1; the main process relays task state, palette and
 * locale from the main window and broadcasts ComfyUI lifecycle directly.
 */
export const FloatingWindow: React.FC = () => {
    const { t, language, setLanguage } = useTranslation();
    const [tasks, setTasks] = useState<FloatWindowTask[]>([]);
    const [themeId, setThemeId] = useState<ThemeId>(readInitialTheme);
    const [status, setStatus] = useState<FloatWindowComfyStatus>({ phase: 'stopped' });
    const languageRef = useRef(language);
    languageRef.current = language;
    const cardRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        let alive = true;
        const applyState = (state: {
            tasks?: FloatWindowTask[];
            themeId?: string;
            language?: string;
            comfyStatus?: FloatWindowComfyStatus | null;
        }) => {
            if (Array.isArray(state.tasks)) setTasks(state.tasks);
            if (typeof state.themeId === 'string' && state.themeId) setThemeId(state.themeId as ThemeId);
            if (
                typeof state.language === 'string' &&
                state.language &&
                state.language !== languageRef.current
            ) {
                setLanguage(state.language as Language);
            }
            if (state.comfyStatus && typeof state.comfyStatus.phase === 'string')
                setStatus(state.comfyStatus);
        };
        void window.electronAPI
            ?.getFloatWindow?.()
            .then((state) => {
                if (alive && state) applyState(state);
            })
            .catch(() => {});
        const offSync = window.electronAPI?.onFloatSync?.((state) => {
            if (alive) applyState(state);
        });
        const offStatus = window.electronAPI?.onComfyStatus?.((event) => {
            if (alive && event && typeof event.phase === 'string') setStatus(event);
        });
        return () => {
            alive = false;
            offSync?.();
            offStatus?.();
        };
        // Lifecycle subscriptions mount once; latest locale is read via the ref.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Paint the same workspace palette as the main window so the panel belongs
    // to the active theme.
    useLayoutEffect(() => {
        const definition = themeById(themeId);
        const tokens = workspaceTokens(definition);
        const root = document.documentElement;
        for (const [variable, value] of Object.entries(tokens)) {
            root.style.setProperty(variable, value);
        }
        root.classList.remove('dark', 'light');
        root.classList.add(definition.fullDark ? 'dark' : 'light');
    }, [themeId]);

    useEffect(() => {
        document.title = t('window.floatWindow');
    }, [t, language]);

    useLayoutEffect(() => {
        const card = cardRef.current;
        if (!card) return;
        const report = () => {
            const next = Math.ceil(card.getBoundingClientRect().height) + 20;
            void window.electronAPI?.resizeFloatWindow?.(next)?.catch(() => {});
        };
        report();
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => report()) : null;
        observer?.observe(card);
        window.addEventListener('resize', report);
        return () => {
            observer?.disconnect();
            window.removeEventListener('resize', report);
        };
    }, []);

    const phase = status.phase || 'stopped';
    const focusMain = () => {
        void window.electronAPI?.focusMainWindow?.();
    };
    const closeFloat = () => {
        void window.electronAPI?.closeFloatWindow?.();
    };

    return (
        <div className="float-shell h-full w-full overflow-hidden p-2.5">
            <div
                ref={cardRef}
                className="overflow-hidden rounded-2xl border border-line bg-surface-card text-ink shadow-lg"
            >
                <div
                    className="flex items-center gap-2 px-3 py-2 select-none"
                    style={dragStyle}
                    title={t('window.floatWindow')}
                >
                    <span className={`h-2 w-2 shrink-0 rounded-full ${statusTone(phase)}`} />
                    <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">
                        {t(PHASE_LABEL[phase] || 'dashboard.stopped')}
                    </span>
                    {typeof status.port === 'number' && status.port > 0 && (
                        <span className="shrink-0 tabular-nums text-[10px] text-ink-faint">
                            :{status.port}
                        </span>
                    )}
                    <button
                        type="button"
                        onClick={focusMain}
                        style={noDragStyle}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-wash hover:text-ink-bright"
                        title={t('window.floatOpenMain')}
                        aria-label={t('window.floatOpenMain')}
                    >
                        <Expand size={12} />
                    </button>
                    <button
                        type="button"
                        onClick={closeFloat}
                        style={noDragStyle}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-red-600 hover:text-white"
                        title={t('window.close')}
                        aria-label={t('window.close')}
                    >
                        <X size={12} />
                    </button>
                </div>

                <div className="border-t border-line/70 px-2.5 py-2" style={noDragStyle} onClick={focusMain}>
                    {tasks.length === 0 ? (
                        <div className="py-0.5 text-[11px] text-ink-muted">{t('window.floatIdle')}</div>
                    ) : (
                        <div className="flex flex-col gap-2">
                            {tasks.map((task) => {
                                const Icon = KIND_ICON[task.kind] || Boxes;
                                const label = task.labelKey ? t(task.labelKey, task.labelVars) : task.label;
                                return (
                                    <div key={task.id} className="flex flex-col gap-1">
                                        <div className="flex items-center gap-1.5 text-[11px]">
                                            <span
                                                className={
                                                    task.state === 'failed'
                                                        ? 'text-red-400'
                                                        : task.state === 'done'
                                                          ? 'text-green-500'
                                                          : 'text-brand'
                                                }
                                            >
                                                {task.state === 'running' ? (
                                                    <Loader2 size={11} className="animate-spin" />
                                                ) : task.state === 'done' ? (
                                                    <Check size={11} />
                                                ) : (
                                                    <X size={11} />
                                                )}
                                            </span>
                                            <Icon size={11} className="shrink-0 text-ink-faint" />
                                            <span className="min-w-0 flex-1 truncate text-ink">{label}</span>
                                            {typeof task.percent === 'number' && (
                                                <span className="shrink-0 tabular-nums text-[10px] text-ink-faint">
                                                    {task.percent}%
                                                </span>
                                            )}
                                        </div>
                                        {task.state === 'running' && (
                                            <div className="h-1 overflow-hidden rounded-full bg-surface-hover/70">
                                                {typeof task.percent === 'number' ? (
                                                    <div
                                                        className="h-full rounded-full bg-blue-500 transition-[width] duration-200"
                                                        style={{ width: `${task.percent}%` }}
                                                    />
                                                ) : (
                                                    <div className="h-full w-full origin-left animate-pulse rounded-full bg-blue-500/70" />
                                                )}
                                            </div>
                                        )}
                                        {task.detail && (
                                            <div className="truncate text-[10px] text-ink-faint">
                                                {task.detail}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

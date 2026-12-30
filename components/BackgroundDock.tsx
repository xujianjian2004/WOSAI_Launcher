import React from 'react';
import { Download, Package, Boxes, Archive, Puzzle, Check, X, Loader2 } from 'lucide-react';
import { BackgroundTask, TaskKind } from '../services/backgroundTasks';
import { useTranslation } from '../i18n';

const KIND_ICON: Record<TaskKind, typeof Download> = {
    install: Download,
    package: Package,
    env: Boxes,
    backup: Archive,
    extension: Puzzle
};

const KIND_TAB: Record<TaskKind, string> = {
    install: 'dashboard',
    package: 'maintenance',
    env: 'maintenance',
    backup: 'maintenance',
    extension: 'versions'
};

interface BackgroundDockProps {
    tasks: BackgroundTask[];
    onNavigate: (tab: string) => void;
    onDismiss: (id: string) => void;
}

/**
 * Floating panel that keeps every in-flight launcher task visible while the user
 * browses other pages. Progress-only; clicking a task jumps to its home page.
 */
export const BackgroundDock: React.FC<BackgroundDockProps> = ({ tasks, onNavigate, onDismiss }) => {
    const { t } = useTranslation();
    if (!tasks.length) return null;
    return (
        <div className="pointer-events-auto flex w-[426px] flex-col gap-1.5">
            {tasks.map((task) => {
                const Icon = KIND_ICON[task.kind];
                const pct = task.percent;
                return (
                    <div
                        key={task.id}
                        className="glass-panel group flex cursor-pointer flex-col gap-1.5 rounded-lg border border-line px-3 py-2.5 transition-colors hover:border-brand"
                        onClick={() => onNavigate(KIND_TAB[task.kind])}
                    >
                        <div className="flex items-center gap-2 text-sm">
                            <span
                                className={
                                    task.state === 'failed'
                                        ? 'text-red-400'
                                        : task.state === 'done'
                                          ? 'text-green-400'
                                          : 'text-ink-muted'
                                }
                            >
                                {task.state === 'running' ? (
                                    <Loader2 size={14} className="animate-spin" />
                                ) : task.state === 'done' ? (
                                    <Check size={14} />
                                ) : (
                                    <X size={14} />
                                )}
                            </span>
                            <Icon size={13} className="shrink-0 text-ink-faint" />
                            <span className="min-w-0 flex-1 truncate text-ink">
                                {task.labelKey ? t(task.labelKey, task.labelVars) : task.label}
                            </span>
                            {typeof pct === 'number' && (
                                <span className="shrink-0 tabular-nums text-xs text-ink-faint">{pct}%</span>
                            )}
                            <button
                                onClick={(event) => {
                                    event.stopPropagation();
                                    onDismiss(task.id);
                                }}
                                className="shrink-0 text-ink-faint hover:text-ink-soft opacity-0 transition-opacity group-hover:opacity-100"
                                aria-label="dismiss"
                            >
                                <X size={12} />
                            </button>
                        </div>
                        {task.state === 'running' && (
                            <div className="h-1 overflow-hidden rounded-full bg-surface-hover/70">
                                {typeof pct === 'number' ? (
                                    <div
                                        className="h-full bg-blue-500 transition-[width] duration-200"
                                        style={{ width: `${pct}%` }}
                                    />
                                ) : (
                                    <div className="h-full w-full origin-left animate-pulse bg-blue-500/70" />
                                )}
                            </div>
                        )}
                        {task.detail && (
                            <div className="truncate text-[11px] text-ink-faint">{task.detail}</div>
                        )}
                    </div>
                );
            })}
        </div>
    );
};

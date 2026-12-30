import type { EnvTaskEvent, BackupTaskEvent, ExtensionUpdateProgress, InstallProgress } from '../types.ts';

/**
 * Pure reducer normalizing the launcher's heterogeneous long-task event streams
 * (install / package / env pip / backup / extension install) into one task list,
 * so a single floating dock can show everything currently in flight even after
 * the user navigates away from the page that started it.
 *
 * Keeping it a pure function makes the mapping testable without the UI.
 */

export type TaskKind = 'install' | 'package' | 'env' | 'backup' | 'extension';

export interface BackgroundTask {
    id: string;
    kind: TaskKind;
    /** Event-provided label; empty when the dock should localise labelKey instead. */
    label: string;
    labelKey?: string;
    labelVars?: Record<string, string | number>;
    /** 0-100, or null for indeterminate. */
    percent: number | null;
    detail?: string;
    state: 'running' | 'done' | 'failed';
    startedAt: number;
    /** Internal stamp used to prune finished tasks; no event may set it. */
    _endedAt?: number;
}

export interface BackgroundTaskState {
    tasks: BackgroundTask[];
}

export const emptyState: BackgroundTaskState = { tasks: [] };

export type TaskAction =
    | { source: 'install'; event: InstallProgress }
    | { source: 'install-done'; ok: boolean; message?: string }
    | {
          source: 'package';
          event: {
              type: string;
              id?: string;
              title?: string;
              message?: string;
              done?: number;
              total?: number;
              failed?: number;
          };
      }
    | { source: 'env'; event: EnvTaskEvent }
    | { source: 'backup'; event: BackupTaskEvent }
    | {
          source: 'extension';
          event: { url: string; stage: string; percent: number; message?: string };
      }
    | { source: 'extension-update'; event: ExtensionUpdateProgress };

const INSTALL_ID = 'install';
const PACKAGE_ID = 'package';
const EXTENSION_PREFIX = 'ext:';

function upsert(tasks: BackgroundTask[], task: BackgroundTask): BackgroundTask[] {
    const index = tasks.findIndex((existing) => existing.id === task.id);
    if (index === -1) return [...tasks, task];
    const next = tasks.slice();
    next[index] = task;
    return next;
}

/** Finished tasks and transient feedback bubbles share one disappearance time. */
export const FEEDBACK_TTL_MS = 5000;

/** Drop completed tasks whose grace window has elapsed; running tasks stay. */
export function pruneFinished(state: BackgroundTaskState, now = Date.now()): BackgroundTaskState {
    const tasks = state.tasks.filter(
        (task) => task.state === 'running' || now - (task._endedAt ?? now) < FEEDBACK_TTL_MS
    );
    return tasks.length === state.tasks.length ? state : { tasks };
}

export function reduce(
    state: BackgroundTaskState,
    action: TaskAction,
    now = Date.now()
): BackgroundTaskState {
    let tasks = state.tasks;

    if (action.source === 'install') {
        const e = action.event;
        const done = e.phase === 'finalize' && e.percent >= 100;
        tasks = upsert(tasks, {
            id: INSTALL_ID,
            kind: 'install',
            label: '',
            labelKey: 'install.title',
            percent: e.percent,
            detail: e.phase,
            state: done ? 'done' : 'running',
            startedAt: startedAtOf(tasks, INSTALL_ID, now)
        });
    } else if (action.source === 'install-done') {
        const existing = tasks.find((t) => t.id === INSTALL_ID);
        tasks = upsert(tasks, {
            id: INSTALL_ID,
            kind: 'install',
            label: '',
            labelKey: 'install.title',
            percent: action.ok ? 100 : (existing?.percent ?? 0),
            detail: action.message,
            state: action.ok ? 'done' : 'failed',
            startedAt: startedAtOf(tasks, INSTALL_ID, now)
        });
    } else if (action.source === 'package') {
        const e = action.event;
        if (e.type === 'done') {
            tasks = upsert(tasks, {
                id: PACKAGE_ID,
                kind: 'package',
                label: '',
                labelKey: 'tasks.packageUpdate',
                percent: 100,
                state: (e.failed ?? 0) > 0 ? 'failed' : 'done',
                startedAt: startedAtOf(tasks, PACKAGE_ID, now)
            });
        } else {
            const percent = e.total ? Math.round(((e.done || 0) / e.total) * 100) : null;
            tasks = upsert(tasks, {
                id: PACKAGE_ID,
                kind: 'package',
                label: '',
                labelKey: 'tasks.packageUpdate',
                percent,
                detail: e.message,
                state: 'running',
                startedAt: startedAtOf(tasks, PACKAGE_ID, now)
            });
        }
    } else if (action.source === 'env') {
        const e = action.event;
        // Quick in-page checks report through the notice toast instead.
        if (e.dock === false) return state;
        const id = `env:${e.taskId}`;
        const label = e.label || '';
        const labelKey = label ? undefined : 'tasks.env';
        if (e.type === 'done') {
            tasks = upsert(tasks, {
                id,
                kind: 'env',
                label,
                labelKey,
                percent: 100,
                state: e.ok ? 'done' : 'failed',
                startedAt: startedAtOf(tasks, id, now)
            });
        } else if (e.type === 'start') {
            tasks = upsert(tasks, {
                id,
                kind: 'env',
                label,
                labelKey,
                percent: null,
                state: 'running',
                startedAt: now
            });
        }
    } else if (action.source === 'backup') {
        const e = action.event;
        // Trigger-based: the size scan (backup-precheck) runs automatically when the
        // backup page opens and shares this channel. Only user-initiated copy jobs
        // (stage/progress/done from backup-run) may surface in the dock.
        if (e.type === 'scan-start' || e.type === 'scan' || e.type === 'scan-done' || e.type === 'log')
            return state;
        const id = 'backup';
        const existing = tasks.find((t) => t.id === id);
        if (e.type === 'done') {
            const label = existing?.label || '';
            tasks = upsert(tasks, {
                id,
                kind: 'backup',
                label,
                labelKey: label ? undefined : existing?.labelKey || 'tasks.backupRestore',
                percent: 100,
                state: e.ok ? 'done' : 'failed',
                startedAt: startedAtOf(tasks, id, now)
            });
        } else {
            const percent = e.totalFiles ? Math.round(((e.copied || 0) / e.totalFiles) * 100) : null;
            const label = e.label || existing?.label || '';
            const stageKey =
                e.stage === 'restore'
                    ? 'backup.modeRestore'
                    : e.stage === 'migrate'
                      ? 'backup.modeMigrate'
                      : 'backup.modeBackup';
            tasks = upsert(tasks, {
                id,
                kind: 'backup',
                label,
                labelKey: label ? undefined : existing?.labelKey || stageKey,
                percent,
                state: 'running',
                startedAt: startedAtOf(tasks, id, now)
            });
        }
    } else if (action.source === 'extension') {
        const e = action.event;
        const id = `${EXTENSION_PREFIX}${e.url}`;
        const failed = e.stage === 'failed';
        const done = e.stage === 'done';
        tasks = upsert(tasks, {
            id,
            kind: 'extension',
            label: '',
            labelKey: 'tasks.installPlugin',
            labelVars: { name: shortName(e.url) },
            percent: done ? 100 : e.percent,
            detail: failed ? e.message || e.stage : e.stage,
            state: failed ? 'failed' : done ? 'done' : 'running',
            startedAt: startedAtOf(tasks, id, now)
        });
    } else if (action.source === 'extension-update') {
        const e = action.event;
        const id = `${EXTENSION_PREFIX}${e.taskId}`;
        const failed = e.stage === 'failed';
        const done = e.stage === 'done';
        const batch = e.mode === 'batch';
        tasks = upsert(tasks, {
            id,
            kind: 'extension',
            label: '',
            labelKey: batch ? 'tasks.updatePlugins' : 'tasks.updatePlugin',
            labelVars: batch ? { index: e.index ?? 1, total: e.total ?? 1 } : { name: e.dirName || '' },
            percent: done ? 100 : e.percent,
            detail: failed || done ? e.message || '' : batch ? e.dirName || e.stage : e.stage,
            state: failed ? 'failed' : done ? 'done' : 'running',
            startedAt: startedAtOf(tasks, id, now)
        });
    }

    // Stamp end time on tasks that just finished, then prune expired ones.
    tasks = tasks.map((task) => {
        if (task.state === 'running') return task;
        if (task._endedAt) return task;
        return { ...task, _endedAt: now };
    });

    return pruneFinished({ tasks }, now);
}

function startedAtOf(tasks: BackgroundTask[], id: string, fallback: number): number {
    return tasks.find((t) => t.id === id)?.startedAt ?? fallback;
}

function shortName(url: string): string {
    const base = url.split(/[\\/]/).pop() || url;
    return base.replace(/\.git$/i, '');
}

export function activeCount(state: BackgroundTaskState): number {
    return state.tasks.filter((t) => t.state === 'running').length;
}

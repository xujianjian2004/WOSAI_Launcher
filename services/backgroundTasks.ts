import type { EnvTaskEvent, BackupTaskEvent, InstallProgress } from '../types.ts';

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
    label: string;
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
          };
      }
    | { source: 'env'; event: EnvTaskEvent }
    | { source: 'backup'; event: BackupTaskEvent }
    | { source: 'extension'; event: { url: string; stage: string; percent: number } };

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

const DONE_GRACE_MS = 6000;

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
            label: '安装 ComfyUI',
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
            label: '安装 ComfyUI',
            percent: action.ok ? 100 : (existing?.percent ?? 0),
            detail: action.ok ? action.message || '完成' : action.message,
            state: action.ok ? 'done' : 'failed',
            startedAt: startedAtOf(tasks, INSTALL_ID, now)
        });
    } else if (action.source === 'package') {
        const e = action.event;
        if (e.type === 'done') {
            tasks = upsert(tasks, {
                id: PACKAGE_ID,
                kind: 'package',
                label: '整合包更新',
                percent: 100,
                state: 'done',
                startedAt: startedAtOf(tasks, PACKAGE_ID, now)
            });
        } else {
            const percent = e.total ? Math.round(((e.done || 0) / e.total) * 100) : null;
            tasks = upsert(tasks, {
                id: PACKAGE_ID,
                kind: 'package',
                label: '整合包更新',
                percent,
                detail: e.message,
                state: 'running',
                startedAt: startedAtOf(tasks, PACKAGE_ID, now)
            });
        }
    } else if (action.source === 'env') {
        const e = action.event;
        const id = `env:${e.taskId}`;
        if (e.type === 'done') {
            tasks = upsert(tasks, {
                id,
                kind: 'env',
                label: e.label || '环境任务',
                percent: 100,
                state: e.ok ? 'done' : 'failed',
                startedAt: startedAtOf(tasks, id, now)
            });
        } else if (e.type === 'start') {
            tasks = upsert(tasks, {
                id,
                kind: 'env',
                label: e.label || '环境任务',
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
        if (e.type === 'done') {
            tasks = upsert(tasks, {
                id,
                kind: 'backup',
                label: tasks.find((t) => t.id === id)?.label || '备份/恢复',
                percent: 100,
                state: e.ok ? 'done' : 'failed',
                startedAt: startedAtOf(tasks, id, now)
            });
        } else {
            const percent = e.totalFiles ? Math.round(((e.copied || 0) / e.totalFiles) * 100) : null;
            const existing = tasks.find((t) => t.id === id);
            const label =
                e.label ||
                existing?.label ||
                (e.stage === 'restore' ? '恢复' : e.stage === 'migrate' ? '迁移' : '备份');
            tasks = upsert(tasks, {
                id,
                kind: 'backup',
                label,
                percent,
                state: 'running',
                startedAt: startedAtOf(tasks, id, now)
            });
        }
    } else if (action.source === 'extension') {
        const e = action.event;
        const id = `${EXTENSION_PREFIX}${e.url}`;
        tasks = upsert(tasks, {
            id,
            kind: 'extension',
            label: `安装插件 ${shortName(e.url)}`,
            percent: e.stage === 'done' ? 100 : e.percent,
            detail: e.stage,
            state: e.stage === 'done' ? 'done' : 'running',
            startedAt: startedAtOf(tasks, id, now)
        });
    }

    // Stamp end time on tasks that just finished, then prune expired ones.
    tasks = tasks.map((task) => {
        if (task.state === 'running') return task;
        if (task._endedAt) return task;
        return { ...task, _endedAt: now };
    });
    tasks = tasks.filter((task) => task.state === 'running' || now - (task._endedAt || now) < DONE_GRACE_MS);

    return { tasks };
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

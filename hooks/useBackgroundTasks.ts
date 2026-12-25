import { useEffect, useState } from 'react';
import {
    reduce as bgReduce,
    pruneFinished,
    emptyState as emptyBgState,
    FEEDBACK_TTL_MS,
    type BackgroundTaskState,
    type TaskAction
} from '../services/backgroundTasks';

/**
 * Background task dock: mirrors every streaming long-task so progress stays
 * visible no matter which page is open.
 */
export function useBackgroundTasks() {
    const [bg, setBg] = useState<BackgroundTaskState>(emptyBgState);

    useEffect(() => {
        if (!window.electronAPI) return;
        const off: Array<() => void> = [];
        const dispatch = (action: TaskAction) => setBg((state) => bgReduce(state, action));
        off.push(
            window.electronAPI.onInstallProgress?.((p) => dispatch({ source: 'install', event: p })) ||
                (() => {})
        );
        off.push(
            window.electronAPI.onInstallDone?.((r) =>
                dispatch({ source: 'install-done', ok: r.ok, message: r.message })
            ) || (() => {})
        );
        off.push(
            window.electronAPI.onPackageProgress?.((p) => dispatch({ source: 'package', event: p })) ||
                (() => {})
        );
        off.push(window.electronAPI.onEnvTask?.((e) => dispatch({ source: 'env', event: e })) || (() => {}));
        off.push(
            window.electronAPI.onBackupTask?.((e) => dispatch({ source: 'backup', event: e })) || (() => {})
        );
        off.push(
            window.electronAPI.onExtensionInstallProgress?.((p) =>
                dispatch({ source: 'extension', event: p })
            ) || (() => {})
        );
        off.push(
            window.electronAPI.onExtensionUpdateProgress?.((p) =>
                dispatch({ source: 'extension-update', event: p })
            ) || (() => {})
        );
        return () =>
            off.forEach((fn) => {
                try {
                    fn();
                } catch (_e) {}
            });
    }, []);

    // Completed tasks have no incoming events left to tick the reducer, so a
    // timer prunes them once the shared feedback TTL elapses.
    useEffect(() => {
        const ended = bg.tasks.filter(
            (task) => task.state !== 'running' && typeof task._endedAt === 'number'
        );
        if (!ended.length) return;
        const nextExpiry = Math.min(...ended.map((task) => (task._endedAt as number) + FEEDBACK_TTL_MS));
        const timer = window.setTimeout(
            () => setBg((state) => pruneFinished(state)),
            Math.max(0, nextExpiry - Date.now()) + 20
        );
        return () => window.clearTimeout(timer);
    }, [bg.tasks]);

    const dismissTask = (id: string) => setBg((state) => ({ tasks: state.tasks.filter((t) => t.id !== id) }));

    return { bg, dismissTask };
}

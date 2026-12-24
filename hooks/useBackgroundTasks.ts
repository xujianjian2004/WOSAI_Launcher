import { useEffect, useState } from 'react';
import {
    reduce as bgReduce,
    emptyState as emptyBgState,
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
        return () =>
            off.forEach((fn) => {
                try {
                    fn();
                } catch (_e) {}
            });
    }, []);

    const dismissTask = (id: string) => setBg((state) => ({ tasks: state.tasks.filter((t) => t.id !== id) }));

    return { bg, dismissTask };
}

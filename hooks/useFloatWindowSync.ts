import { useCallback, useEffect, useState } from 'react';
import type { BackgroundTask } from '../services/backgroundTasks';

/**
 * Mirrors the main window's task list, palette and locale to the always-on-top
 * desktop float window, and exposes its persisted enabled state for the title
 * bar toggle. The float window itself is created and owned by the main process.
 */
export function useFloatWindowSync(tasks: BackgroundTask[], themeId: string, language: string) {
    const [enabled, setEnabled] = useState(false);

    useEffect(() => {
        let alive = true;
        void window.electronAPI
            ?.getFloatWindow?.()
            .then((state) => {
                if (alive && state) setEnabled(Boolean(state.enabled));
            })
            .catch(() => {
                /* demo/headless environments have no float window */
            });
        const off = window.electronAPI?.onFloatWindowState?.((state) => setEnabled(Boolean(state?.enabled)));
        return () => {
            alive = false;
            off?.();
        };
    }, []);

    useEffect(() => {
        void window.electronAPI?.syncFloatWindow?.({ tasks, themeId, language })?.catch(() => {
            /* bridge unavailable */
        });
    }, [tasks, themeId, language]);

    const toggle = useCallback(async (next: boolean) => {
        try {
            const result = await window.electronAPI?.setFloatWindow?.(next);
            if (result) setEnabled(Boolean(result.enabled));
            return result?.enabled;
        } catch (_error) {
            return undefined;
        }
    }, []);

    return { floatEnabled: enabled, toggleFloatWindow: toggle };
}

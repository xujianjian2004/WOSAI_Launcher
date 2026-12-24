import { useEffect, useState } from 'react';
import type { Notify, Translate } from './types';

/**
 * Render guard: when a GPU crash dropped us to a fallback mode, reflect it in
 * the DOM (drop blur/transitions under 'safe') and tell the user once.
 */
export function useRenderGuard(notify: Notify, t: Translate): boolean {
    const [safeUi, setSafeUi] = useState(false);

    useEffect(() => {
        if (!window.electronAPI?.getRenderGuard) return;
        window.electronAPI
            .getRenderGuard()
            .then((res) => {
                if (res?.ok) {
                    setSafeUi(Boolean(res.current.safeUi));
                    if (res.current.escalated) {
                        notify({
                            text: t('app.renderEscalatedNotice', {
                                from: res.current.escalatedFrom || 'auto',
                                to: res.current.mode
                            }),
                            tone: 'info'
                        });
                    }
                }
            })
            .catch(() => {
                /* demo mode */
            });
        // Run once on mount: the guard reports the mode chosen for this session.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return safeUi;
}

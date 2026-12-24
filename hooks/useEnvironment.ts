import { useCallback, useEffect, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { AppSettings, EnvironmentSummary } from '../types';
import { errorMessage } from '../services/errorText';
import type { Notify, Translate } from './types';

export interface EnvironmentOptions {
    settings: AppSettings;
    setSettings: Dispatch<SetStateAction<AppSettings>>;
    detectLocalVersion: (targetSettings: AppSettings) => Promise<void>;
    notify: Notify;
    t: Translate;
}

/**
 * Environment roster + launch onboarding: loads the persisted roster and active
 * environment on startup, switches between environments in place, and offers the
 * install wizard when no usable ComfyUI is detected.
 */
export function useEnvironment({ settings, setSettings, detectLocalVersion, notify, t }: EnvironmentOptions) {
    // Multi-environment: the title-bar switcher + management live here so a switch
    // can reload settings and re-detect the version in place.
    const [environments, setEnvironments] = useState<EnvironmentSummary[]>([]);
    const [activeEnvId, setActiveEnvId] = useState('');

    // Install-onboarding: when no usable ComfyUI is detected the wizard is offered
    // so the product actually delivers its "install ComfyUI" promise.
    const [installed, setInstalled] = useState(true);
    const [showWizard, setShowWizard] = useState(false);

    const handleInstalled = useCallback(() => {
        setInstalled(true);
        setShowWizard(false);
        // A reload re-runs the mount effects (settings + version detection) against
        // the now-installed environment, which is the cleanest consistent state.
        window.location.reload();
    }, []);

    const switchEnvironment = useCallback(
        async (id: string) => {
            if (!window.electronAPI?.envSetActive || id === activeEnvId) return;
            // ComfyUI is per-environment; switching while running would misattribute the
            // process. Running is allowed only when stopped (caller enforces that).
            try {
                const res = await window.electronAPI.envSetActive(id);
                if (res?.ok) {
                    if (res.settings) setSettings((prev) => ({ ...prev, ...res.settings }));
                    setEnvironments(res.environments || []);
                    setActiveEnvId(res.activeEnvId || '');
                    detectLocalVersion(res.settings || settings);
                    const name =
                        (res.environments || []).find((e) => e.id === res.activeEnvId)?.name ||
                        res.activeEnvId ||
                        '';
                    notify({ text: t('env.switched', { name }), tone: 'success' });
                } else if (res?.message) {
                    notify({ text: res.message, tone: 'error' });
                }
            } catch (error) {
                console.error('[Environment] switch failed:', error);
                notify({ text: errorMessage(error), tone: 'error' });
            }
        },
        [activeEnvId, settings, setSettings, t, detectLocalVersion, notify]
    );

    // Reload everything the backend owns after an environment mutation from Settings
    // (add / remove / activate), so the title bar and detected version stay in sync.
    const reloadFromBackend = useCallback(async () => {
        if (!window.electronAPI) return;
        let savedSettings: AppSettings | null = null;
        try {
            savedSettings = await window.electronAPI.loadSettings();
            if (savedSettings) setSettings((prev) => ({ ...prev, ...savedSettings! }));
        } catch (error) {
            console.error('[Bootstrap] reload loadSettings failed:', error);
        }
        try {
            const res = await window.electronAPI.envList?.();
            if (res?.ok) {
                setEnvironments(res.environments || []);
                setActiveEnvId(res.activeEnvId || '');
            }
        } catch (error) {
            console.error('[Bootstrap] reload envList failed:', error);
        }
        detectLocalVersion(savedSettings || settings);
    }, [detectLocalVersion, settings, setSettings]);

    // Load settings + environments on startup, then detect the active version.
    useEffect(() => {
        const bootstrap = async () => {
            if (!window.electronAPI) return;
            let effective: AppSettings = settings;
            try {
                const savedSettings = await window.electronAPI.loadSettings();
                if (savedSettings) {
                    effective = { ...settings, ...savedSettings };
                    setSettings((prev) => ({ ...prev, ...savedSettings }));
                }
            } catch (error) {
                console.error('[Bootstrap] loadSettings failed:', error);
            }
            try {
                if (window.electronAPI.envList) {
                    const res = await window.electronAPI.envList();
                    if (res?.ok) {
                        setEnvironments(res.environments || []);
                        setActiveEnvId(res.activeEnvId || '');
                    }
                }
            } catch (error) {
                console.error('[Bootstrap] envList failed:', error);
            }
            // Installation check must run AFTER settings load: a custom comfyDir only
            // exists in persisted settings, not in DEFAULT_SETTINGS.
            try {
                if (window.electronAPI.installCheckState) {
                    const state = await window.electronAPI.installCheckState(effective);
                    if (state.ok && !state.installed) {
                        setInstalled(false);
                        setShowWizard(true);
                    } else if (state.installed) {
                        setInstalled(true);
                    }
                }
            } catch (error) {
                console.error('[Bootstrap] installCheckState failed:', error);
            }
            detectLocalVersion(effective);
        };
        bootstrap();
        // Run once on mount: reads the persisted settings and environment roster.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return {
        environments,
        activeEnvId,
        installed,
        showWizard,
        setShowWizard,
        handleInstalled,
        switchEnvironment,
        reloadFromBackend
    };
}

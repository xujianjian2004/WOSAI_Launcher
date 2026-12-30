import React, { useCallback, useEffect, useMemo, useState, Suspense } from 'react';
import { HardDriveDownload } from 'lucide-react';
import { useTranslation } from './i18n';
import buildInfo from './build-info.json';
import electronDefaults from './electron/defaults.json';
import { Dashboard } from './components/Dashboard';
import { AppTitleBar } from './components/AppTitleBar';
import { AppSidebar } from './components/AppSidebar';
import { AppOverlays } from './components/AppOverlays';
import { useLogs, type LogBatchEntry } from './hooks/useLogs';
import { useBackgroundTasks } from './hooks/useBackgroundTasks';
import { useLocalVersion } from './hooks/useLocalVersion';
import { useEnvironment } from './hooks/useEnvironment';
import { useComfyControl } from './hooks/useComfyControl';
import { useVersionSwitch } from './hooks/useVersionSwitch';
import { useRenderGuard } from './hooks/useRenderGuard';
import { AppStatus, type AppSettings, type Notice, type TabView } from './types';
import { themeById, workspaceTokens, buildTokens } from './services/theme';
import { refreshWindowMaterial } from './services/windowMaterial';
import { useTheme } from './ThemeContext';

// Route-level code splitting: the landing page (Dashboard) ships in the entry
// chunk; every other page is a lazy chunk fetched on first visit and warmed in
// the background while the app is idle, so switching tabs stays instant.
const Versions = React.lazy(() => import('./components/Versions').then((m) => ({ default: m.Versions })));
const Settings = React.lazy(() => import('./components/Settings').then((m) => ({ default: m.Settings })));
const Console = React.lazy(() => import('./components/Console').then((m) => ({ default: m.Console })));
const MaintenancePage = React.lazy(() =>
    import('./components/MaintenancePage').then((m) => ({ default: m.MaintenancePage }))
);
const AppearancePage = React.lazy(() =>
    import('./components/AppearancePage').then((m) => ({ default: m.AppearancePage }))
);
const ResourcesPage = React.lazy(() =>
    import('./components/ResourcesPage').then((m) => ({ default: m.ResourcesPage }))
);
const Workflows = React.lazy(() => import('./components/Workflows').then((m) => ({ default: m.Workflows })));
const About = React.lazy(() => import('./components/About').then((m) => ({ default: m.About })));

// Local chunk (file://) loads in a few ms; the fallback is a quiet placeholder,
// not a spinner — it should never flash for long.
const PageSkeleton: React.FC = () => (
    <div className="h-full w-full p-8" aria-hidden="true">
        <div className="ui-skeleton h-6 w-40 rounded" />
        <div className="ui-skeleton mt-6 h-24 rounded-lg" />
        <div className="ui-skeleton mt-3 h-24 rounded-lg" />
    </div>
);

// Default settings — single source shared with the main process (electron/defaults.json).
// Empty paths mean auto-detect the environment; the environment roster is owned by main.
const DEFAULT_SETTINGS: AppSettings = electronDefaults;

const App: React.FC = () => {
    const { t } = useTranslation();
    const { themeId } = useTheme();
    // The workspace is calm, tinted paper: the canvas receives the workspace
    // palette, while chrome outside .ui-canvas (title bar, rail) keeps the
    // theme's real palette from buildTokens — otherwise a dark chrome would sit
    // under light-paper ink.
    const canvasTokens = useMemo(() => workspaceTokens(themeById(themeId)) as React.CSSProperties, [themeId]);
    const chromeTokens = useMemo(() => buildTokens(themeById(themeId)) as React.CSSProperties, [themeId]);
    // Full-dark palettes paint their own surfaces, so the canvas must not borrow
    // the paper palette ramps (status inks, greens, ambers) either.
    const fullDark = themeById(themeId).fullDark;

    const [currentTab, setCurrentTab] = useState<TabView>('dashboard');
    const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
    // Transient feedback for actions that happen in the background; the toast
    // counts itself out (see AppOverlays).
    const [notice, setNotice] = useState<Notice | null>(null);
    // Close prompt: the main process asks before closing (X button, Alt+F4, task
    // bar close); this collects the choice and an optional "remember".
    const [closeDialog, setCloseDialog] = useState(false);
    const [closeRemember, setCloseRemember] = useState(false);
    // Footer version hash → jump to the Versions page on the matching tab. The
    // request is consumed once by Versions so later manual visits keep the user's
    // own last choice.
    const [versionJump, setVersionJump] = useState<'stable' | 'dev' | null>(null);
    // Plugin changes made while ComfyUI is alive are not hot-loaded; only mark
    // this after a successful mutation so a cold/boot-adopted session stays quiet.
    const [extensionRestartRequired, setExtensionRestartRequired] = useState(false);

    // Launcher Version Info
    const [launcherVersion, setLauncherVersion] = useState<{ version: string; buildDate: string }>(buildInfo);

    const safeUi = useRenderGuard(setNotice, t);
    // Mirror the resolved native material onto <html> (.native-material), once at
    // boot and again if the render guard vetoes it mid-session.
    useEffect(() => {
        void refreshWindowMaterial({ safeUi });
    }, [safeUi]);

    const { logs, addLogEntries, addLog, clearedSnapshot, handleClearLogs, handleUndoClear } = useLogs();
    const { bg, dismissTask } = useBackgroundTasks();
    const {
        localComfyVersion,
        setLocalComfyVersion,
        currentVersionId,
        setCurrentVersionId,
        kernelChannel,
        detectLocalVersion,
        refreshKernelChannel
    } = useLocalVersion({ addLog, t });
    const {
        environments,
        activeEnvId,
        installed,
        showWizard,
        setShowWizard,
        handleInstalled,
        switchEnvironment,
        reloadFromBackend
    } = useEnvironment({ settings, setSettings, detectLocalVersion, notify: setNotice, t });
    const { status, mode, setMode, crashed, setCrashed, hasStopped, handleStart, handleStop, handleOpenCmd } =
        useComfyControl({ settings, addLog, notify: setNotice, t });
    // A stopped or freshly started ComfyUI loads the current plugin tree, so any
    // previously pending restart hint is no longer needed. Clearing on STARTING
    // covers changes made while stopped (or after a crash): otherwise starting
    // would inherit the stale flag and immediately claim another restart is needed.
    useEffect(() => {
        if (status === AppStatus.STOPPED || status === AppStatus.STARTING || status === AppStatus.RUNNING) {
            setExtensionRestartRequired(false);
        }
    }, [status]);
    const { isUpdating, handleVersionUpdate } = useVersionSwitch({
        settings,
        addLog,
        notify: setNotice,
        t,
        setCurrentVersionId,
        setLocalComfyVersion,
        refreshKernelChannel,
        status,
        stopComfy: handleStop
    });

    useEffect(() => {
        if (!window.electronAPI?.onCloseRequested) return;
        return window.electronAPI.onCloseRequested(() => {
            setCloseRemember(false);
            setCloseDialog(true);
        });
    }, []);

    const chooseCloseAction = useCallback(
        (action: 'quit' | 'tray' | 'cancel') => {
            setCloseDialog(false);
            void window.electronAPI?.windowCloseAction?.({ action, remember: closeRemember });
        },
        [closeRemember]
    );

    const jumpToVersions = useCallback(() => {
        setVersionJump(kernelChannel || 'dev');
        setCurrentTab('versions');
    }, [kernelChannel]);

    // ComfyUI is per-environment; switching while running would misattribute the
    // process, so require a stop first.
    const handleSwitchEnvironment = useCallback(
        (id: string) => {
            if (id === activeEnvId) return;
            if (status === AppStatus.RUNNING || status === AppStatus.STARTING) {
                setNotice({ text: t('env.stopBeforeSwitch'), tone: 'error' });
                return;
            }
            void switchEnvironment(id);
        },
        [activeEnvId, status, switchEnvironment, t]
    );

    // Fetch launcher version on startup
    useEffect(() => {
        const fetchLauncherVersion = async () => {
            if (window.electronAPI?.getLauncherVersion) {
                try {
                    const versionInfo = await window.electronAPI.getLauncherVersion();
                    setLauncherVersion(versionInfo);
                } catch (error) {
                    console.error('[Launcher Version] Failed to fetch:', error);
                }
            }
        };
        fetchLauncherVersion();
    }, []);

    // Warm every lazy page chunk while the app is idle, so the first visit to
    // any tab renders instantly (same specifiers as React.lazy -> shared cache).
    useEffect(() => {
        const prefetch = () => {
            import('./components/Versions').catch(() => {});
            import('./components/Settings').catch(() => {});
            import('./components/Console').catch(() => {});
            import('./components/MaintenancePage').catch(() => {});
            import('./components/AppearancePage').catch(() => {});
            import('./components/ResourcesPage').catch(() => {});
            import('./components/Workflows').catch(() => {});
            import('./components/About').catch(() => {});
        };
        const idleWindow = window as Window & {
            requestIdleCallback?: (cb: () => void, opts: { timeout: number }) => number;
            cancelIdleCallback?: (handle: number) => void;
        };
        const idle = idleWindow.requestIdleCallback;
        if (idle) {
            const h = idle(prefetch, { timeout: 4000 });
            return () => idleWindow.cancelIdleCallback?.(h);
        }
        const timer = window.setTimeout(prefetch, 2500);
        return () => window.clearTimeout(timer);
    }, []);

    // Log stream from the backend (batched). Process lifecycle events are
    // subscribed in useComfyControl; this one runs once on mount.
    useEffect(() => {
        if (!window.electronAPI) {
            addLog(t('app.demoMode'), 'error');
            return;
        }
        const api = window.electronAPI;
        // Payload is a batch array (main process coalesces ~60ms of lines).
        const handleLog = (_event: unknown, batch: LogBatchEntry[]) => {
            addLogEntries(batch);
        };
        api.onLog(handleLog);
        return () => {
            api.removeLogListener(handleLog);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const renderContent = () => {
        switch (currentTab) {
            case 'dashboard':
                return (
                    <Dashboard
                        status={status}
                        activeEnvId={activeEnvId}
                        mode={mode}
                        comfyVersion={localComfyVersion}
                        launcherVersion={launcherVersion}
                        onToggleMode={setMode}
                        onStart={handleStart}
                        onStop={handleStop}
                        onVersionJump={jumpToVersions}
                        onNotify={(text, tone) => setNotice({ text, tone: tone || 'info' })}
                    />
                );
            case 'console':
                return (
                    <Console
                        logs={logs}
                        status={status}
                        onOpenCmd={handleOpenCmd}
                        onClearLogs={handleClearLogs}
                        onStart={handleStart}
                        onStop={handleStop}
                        onNotify={addLog}
                    />
                );
            case 'versions':
                return (
                    <Versions
                        onUpdate={handleVersionUpdate}
                        currentVersionId={currentVersionId}
                        isUpdating={isUpdating}
                        useProxy={settings.useGitHubProxy || false}
                        initialChannel={versionJump}
                        onInitialChannelConsumed={() => setVersionJump(null)}
                        onProxyToggle={(enabled) => {
                            const newSettings = { ...settings, useGitHubProxy: enabled };
                            setSettings(newSettings);
                            if (window.electronAPI) window.electronAPI.saveSettings(newSettings);
                            addLog(t(enabled ? 'app.proxyEnabled' : 'app.proxyDisabled'), 'system');
                        }}
                        localVersion={localComfyVersion}
                        settings={settings}
                        comfyRunning={status === AppStatus.RUNNING || status === AppStatus.STARTING}
                        restartRequired={extensionRestartRequired}
                        onExtensionChanged={() => setExtensionRestartRequired(true)}
                        onNotify={(text, tone) => setNotice({ text, tone: tone || 'info' })}
                    />
                );
            case 'maintenance':
                return (
                    <MaintenancePage
                        settings={settings}
                        onSaveSettings={(next) => {
                            setSettings((prev) =>
                                JSON.stringify(prev) === JSON.stringify(next) ? prev : next
                            );
                            if (window.electronAPI) window.electronAPI.saveSettings(next);
                        }}
                        onNotify={(text, tone) => setNotice({ text, tone: tone || 'info' })}
                        onOpenSettings={() => setCurrentTab('settings')}
                    />
                );
            case 'appearance':
                return <AppearancePage />;
            case 'settings':
                return (
                    <Settings
                        settings={settings}
                        onEnvChanged={reloadFromBackend}
                        onSave={(s) => {
                            // Keep the previous object identity when nothing changed, otherwise
                            // the settings form would echo the value back and re-save forever.
                            setSettings((prev) => (JSON.stringify(prev) === JSON.stringify(s) ? prev : s));
                            if (window.electronAPI) window.electronAPI.saveSettings(s);
                        }}
                    />
                );
            case 'resources':
                return <ResourcesPage settings={settings} onViewLogs={() => setCurrentTab('console')} />;
            case 'workflows':
                return (
                    <Workflows
                        settings={settings}
                        onNotify={(text, tone) => setNotice({ text, tone: tone || 'info' })}
                    />
                );
            case 'about':
                return <About version={launcherVersion.version} />;
            default:
                return null;
        }
    };

    return (
        <div
            className={`app-shell h-screen w-screen flex flex-col bg-surface-page text-ink-bright overflow-hidden${safeUi ? ' render-safe' : ''}`}
        >
            <AppTitleBar
                version={launcherVersion.version}
                environments={environments}
                activeEnvId={activeEnvId}
                onSwitchEnvironment={handleSwitchEnvironment}
                onManageEnvironment={() => setCurrentTab('settings')}
                status={status}
                hasStopped={hasStopped}
                chromeTokens={chromeTokens}
            />

            {/* Main Content */}
            <div className="flex-1 flex overflow-hidden">
                <AppSidebar currentTab={currentTab} onSelect={setCurrentTab} chromeTokens={chromeTokens} />

                {/* Content Area */}
                <div
                    className={`ui-canvas${fullDark ? ' is-dark' : ''} flex-1 overflow-hidden relative`}
                    style={canvasTokens}
                >
                    {/* Key on currentTab: switching tabs remounts this wrapper, which
              replays `.ui-page-enter` (soft rise + fade). Reduced-motion users
              see an instant swap — the global media block zeroes animation. */}
                    <div key={currentTab} className="ui-page-enter h-full w-full">
                        <Suspense fallback={<PageSkeleton />}>{renderContent()}</Suspense>
                    </div>

                    {/* Not-installed nudge: reopen the wizard without waiting for startup. */}
                    {!installed && !showWizard && (
                        <div className="absolute top-3 left-1/2 z-40 -translate-x-1/2 animate-fade-up">
                            <div className="glass-panel flex items-center gap-3 rounded-lg border border-blue-600/40 px-4 py-2">
                                <HardDriveDownload size={16} className="text-blue-400" />
                                <span className="text-sm text-ink">{t('install.notInstalledBanner')}</span>
                                <button
                                    onClick={() => setShowWizard(true)}
                                    className="ui-btn-primary px-3 py-1.5"
                                >
                                    {t('install.open')}
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            <AppOverlays
                crashed={crashed}
                onRestart={handleStart}
                onViewLogs={() => {
                    setCrashed(false);
                    setCurrentTab('console');
                }}
                clearedSnapshot={clearedSnapshot}
                onUndoClear={handleUndoClear}
                notice={notice}
                onDismissNotice={() => setNotice(null)}
                closeDialog={closeDialog}
                closeRemember={closeRemember}
                onCloseRememberChange={setCloseRemember}
                onDismissCloseDialog={() => setCloseDialog(false)}
                onChooseCloseAction={chooseCloseAction}
                bg={bg}
                onDismissTask={dismissTask}
                onNavigate={(tab) => setCurrentTab(tab as TabView)}
                showWizard={showWizard}
                settings={settings}
                onCloseWizard={() => setShowWizard(false)}
                onInstalled={handleInstalled}
            />
        </div>
    );
};

export default App;

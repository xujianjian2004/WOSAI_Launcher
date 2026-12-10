import React, { useMemo, useState, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { Play, Terminal, Layers, Settings as SettingsIcon, Boxes, Palette, Info, AlertCircle, CheckCircle2, X, Undo2, Minus, Square, Wrench, HelpCircle } from 'lucide-react';
import { useTranslation } from './i18n';
import buildInfo from './build-info.json';
import { Dashboard } from './components/Dashboard';
import { Versions } from './components/Versions';
import { Settings } from './components/Settings';
import { Console } from './components/Console';
import { MaintenancePage } from './components/MaintenancePage';
import { AppearancePage } from './components/AppearancePage';
import { ResourcesPage } from './components/ResourcesPage';
import { About } from './components/About';
import { TooltipLayer } from './components/TooltipLayer';
import { AppStatus, RunMode, LogEntry, AppSettings, TabView, VersionInfo } from './types';
import { themeById, workspaceTokens, buildTokens } from './services/theme';
import { useTheme } from './ThemeContext';

/**
 * The workspace is calm, tinted paper: the palette arrives as a low-chroma
 * surface tint plus the title bar, the rail and every accent (buttons,
 * selection, focus, indicators). Nothing floods the page, and no surface is
 * stark white, which is what made long sessions uncomfortable.
 */
const canvasTokensFor = (themeId: string) => workspaceTokens(themeById(themeId as never)) as React.CSSProperties;

// Default settings - empty paths mean auto-detect the environment
const DEFAULT_SETTINGS: AppSettings = {
  comfyDir: '',    // Empty = auto-detect the ComfyUI install root
  pythonPath: '',  // Empty = use the detected environment's Python
  gitPath: '',     // Empty = use bundled/system git
  customArgs: '',
  useGitHubProxy: false,
  psPluginPath: '',  // Empty = default path
  // Network Defaults matching main.cjs
  useGithubMirror: false,
  githubMirrorUrl: 'https://ghproxy.net/',
  usePypiMirror: false,
  pypiMirrorUrl: 'https://pypi.tuna.tsinghua.edu.cn/simple',
  useHfMirror: false,
  hfMirrorUrl: 'https://hf-mirror.com'
};

// Background feedback dismisses itself; the visible countdown makes that
// predictable instead of surprising.
const NOTICE_SECONDS = 5;

const App: React.FC = () => {
  const { t } = useTranslation();
  const { themeId } = useTheme();
  const canvasTokens = useMemo(() => canvasTokensFor(themeId), [themeId]);
  // The title bar and the rail sit outside .ui-canvas, so they never receive the
  // paper overrides; they must carry the theme's real palette (buildTokens), not
  // the paper canvasTokens — otherwise a dark chrome ends up under light-paper ink.
  const chromeTokens = useMemo(() => buildTokens(themeById(themeId as never)) as React.CSSProperties, [themeId]);
  // Full-dark palettes paint their own surfaces, so the canvas must not borrow
  // the paper palette ramps (status inks, greens, ambers) either.
  const fullDark = themeById(themeId as never).fullDark;
  const [currentTab, setCurrentTab] = useState<TabView>('dashboard');
  const [status, setStatus] = useState<AppStatus>(AppStatus.STOPPED);
  const [mode, setMode] = useState<RunMode>(RunMode.GPU);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  // State for version management
  const [currentVersionId, setCurrentVersionId] = useState<string>("Unknown");
  const [isUpdating, setIsUpdating] = useState(false);
  // Ref guard keeps handleVersionUpdate stable, so the version list rows are
  // not re-rendered on every unrelated state change.
  const updatingRef = useRef(false);

  // ComfyUI Local Version Info
  const [localComfyVersion, setLocalComfyVersion] = useState<{ hash: string, fullHash: string, date: string }>({ hash: 'Loading...', fullHash: '', date: '' });

  // Lifecycle feedback: the backend reports the real process state, so the UI
  // never has to guess it from log text.
  const [notice, setNotice] = useState<{ text: string, tone: 'info' | 'error' | 'success' } | null>(null);
  const [noticeSeconds, setNoticeSeconds] = useState(NOTICE_SECONDS);

  useEffect(() => {
    if (!notice) return;
    setNoticeSeconds(NOTICE_SECONDS);
    const deadline = Date.now() + NOTICE_SECONDS * 1000;
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setNoticeSeconds(left);
      if (left === 0) setNotice(null);
    }, 200);
    return () => clearInterval(timer);
  }, [notice]);
  const [crashed, setCrashed] = useState(false);

  // Close prompt: the main process asks before closing (X button, Alt+F4, task
  // bar close); this collects the choice and an optional "remember".
  const [closeDialog, setCloseDialog] = useState(false);
  const [closeRemember, setCloseRemember] = useState(false);

  useEffect(() => {
    if (!window.electronAPI?.onCloseRequested) return;
    return window.electronAPI.onCloseRequested(() => {
      setCloseRemember(false);
      setCloseDialog(true);
    });
  }, []);

  const chooseCloseAction = useCallback((action: 'quit' | 'tray' | 'cancel') => {
    setCloseDialog(false);
    void window.electronAPI?.windowCloseAction?.({ action, remember: closeRemember });
  }, [closeRemember]);

  // Launcher Version Info
  const [launcherVersion, setLauncherVersion] = useState<{ version: string; buildDate: string }>(buildInfo);

  const addLog = useCallback((message: string, type: 'info' | 'error' | 'system' = 'info') => {
    setLogs(prev => {
      const next = [...prev, {
        id: Date.now(),
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        message,
        type
      }];
      // Keep the buffer bounded so a long session cannot freeze the renderer.
      return next.length > 5000 ? next.slice(next.length - 5000) : next;
    });
  }, []);

  // Clearing the console is recoverable: the previous buffer stays around
  // for a short while so the user can undo a mis-click.
  const [clearedSnapshot, setClearedSnapshot] = useState<LogEntry[] | null>(null);

  const handleClearLogs = useCallback(() => {
    setClearedSnapshot(prev => prev ?? logs);
    setLogs([]);
  }, [logs]);

  const handleUndoClear = useCallback(() => {
    setClearedSnapshot(snapshot => {
      if (snapshot) setLogs(snapshot);
      return null;
    });
  }, []);

  useEffect(() => {
    if (!clearedSnapshot) return;
    const timer = window.setTimeout(() => setClearedSnapshot(null), 8000);
    return () => window.clearTimeout(timer);
  }, [clearedSnapshot]);

  // Load settings on startup
  useEffect(() => {
    const loadConfig = async () => {
      if (window.electronAPI) {
        const savedSettings = await window.electronAPI.loadSettings();
        if (savedSettings) {
          console.log('Loaded settings:', savedSettings);
          setSettings(prev => ({ ...prev, ...savedSettings }));
        }
      }
    };
    loadConfig();
  }, []);

  // Fetch local version on startup
  useEffect(() => {
    const fetchLocalInfo = async () => {
      if (window.electronAPI) {
        try {
          console.log('[Version Detection] Starting...');
          // Get Short Hash
          const hash = await window.electronAPI.gitCommand('rev-parse --short HEAD', settings);
          // Get Full Hash
          const fullHash = await window.electronAPI.gitCommand('rev-parse HEAD', settings);
          // Get Date in ISO format
          const dateRaw = await window.electronAPI.gitCommand('log -1 --format=%ci', settings);

          const trimmedHash = hash.trim();
          const trimmedFullHash = fullHash.trim();
          let trimmedDate = dateRaw.trim();

          // Convert ISO date to zh-CN format to match list
          if (trimmedDate) {
            try {
              const date = new Date(trimmedDate);
              trimmedDate = date.toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-');
            } catch (e) {
              console.error('Date parsing error:', e);
            }
          }

          if (trimmedHash && trimmedHash !== '') {
            setLocalComfyVersion({
              hash: trimmedHash,
              fullHash: trimmedFullHash,
              date: trimmedDate || ''
            });
            setCurrentVersionId(trimmedHash);
            console.log('[Version Detection] Success! Version:', trimmedHash, 'Full:', trimmedFullHash);
          } else {
            setLocalComfyVersion({ hash: 'Unknown', fullHash: '', date: '' });
            setCurrentVersionId('Unknown');
          }
        } catch (e: any) {
          console.error("[Version Detection] Error:", e);
          setLocalComfyVersion({ hash: 'Error', fullHash: '', date: '' });
          setCurrentVersionId('Error');
          addLog(t('app.versionDetectFailed', { message: e?.message || String(e) }), 'error');
        }
      } else {
        setLocalComfyVersion({ hash: 'Demo-Mode', fullHash: '', date: '2025-01-01' });
      }
    };
    fetchLocalInfo();
    // Only on mount: a language change must not re-run the Git detection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fetch launcher version on startup
  useEffect(() => {
    const fetchLauncherVersion = async () => {
      if (window.electronAPI?.getLauncherVersion) {
        try {
          const versionInfo = await window.electronAPI.getLauncherVersion();
          setLauncherVersion(versionInfo);
          console.log('[Launcher Version]', versionInfo);
        } catch (error) {
          console.error('[Launcher Version] Failed to fetch:', error);
        }
      }
    };
    fetchLauncherVersion();
  }, []);

  // Listen for logs and real process lifecycle events from the Electron backend
  useEffect(() => {
    if (window.electronAPI) {
      const handleLog = (_event: any, log: { message: string, type: 'info' | 'error' | 'system' }) => {
        addLog(log.message, log.type);
      };

      window.electronAPI.onLog(handleLog);

      // The backend tells us exactly when the server is up or down.
      const unsubscribeStatus = window.electronAPI.onComfyStatus((status) => {
        if (status.phase === 'starting') setStatus(AppStatus.STARTING);
        if (status.phase === 'running') {
          setStatus(AppStatus.RUNNING);
          setCrashed(false);
          setNotice(null);
        }
        if (status.phase === 'stopping') setStatus(AppStatus.STOPPING);
        if (status.phase === 'stopped') {
          setStatus(AppStatus.STOPPED);
          setCrashed(false);
        }
        if (status.phase === 'crashed') {
          setStatus(AppStatus.STOPPED);
          setCrashed(true);
        }
      });

      // Cleanup listener
      return () => {
        window.electronAPI.removeLogListener(handleLog);
        unsubscribeStatus();
      };
    } else {
      addLog(t('app.demoMode'), 'error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Only on mount: the log stream is registered once.

  const handleStart = async () => {
    if (status === AppStatus.RUNNING || status === AppStatus.STARTING) return;

    setCrashed(false);
    setNotice(null);
    setStatus(AppStatus.STARTING);
    try {
      if (window.electronAPI) {
        await window.electronAPI.startComfy(settings, mode);
      } else {
        addLog(t('app.demoStart'), 'system');
        setTimeout(() => {
          addLog(t('app.demoStarted'), "info");
          setStatus(AppStatus.RUNNING);
        }, 1000);
      }
    } catch (e) {
      setStatus(AppStatus.STOPPED);
      addLog(t('app.startFailed', { message: String(e) }), 'error');
      setNotice({ text: String(e), tone: 'error' });
    }
  };

  const handleStop = async () => {
    setStatus(AppStatus.STOPPING);
    try {
      if (window.electronAPI) {
        await window.electronAPI.stopComfy();
      } else {
        setTimeout(() => setStatus(AppStatus.STOPPED), 1000);
      }
    } finally {
      // The process-exit event also lands here; setting it twice is harmless
      // and guarantees the button never stays stuck in "stopping".
      setStatus(AppStatus.STOPPED);
    }
  };

  const handleOpenCmd = async () => {
    if (window.electronAPI) {
      addLog(t('app.openTerminal'), "system");
      await window.electronAPI.openTerminal(settings);
    } else {
      alert(t('app.terminalDesktopOnly'));
    }
  };


  const handleVersionUpdate = useCallback(async (version: VersionInfo) => {
    if (updatingRef.current) return;
    updatingRef.current = true;
    setIsUpdating(true);
    // The page stays put: the switch reports itself through the log and the
    // notice, so the user does not lose the version list they picked from.

    try {
      addLog(t('app.switchPreparing', { version: version.id }), 'system');

      if (window.electronAPI) {
        // Use the full hash when available: a short hash from a different
        // remote may not exist in this checkout at all.
        const target = (version.fullId || version.id).trim();

        // The version list refresh already fetched the remote. A blanket
        // `fetch origin --tags` costs ~30s on mirrors and stalls the whole
        // switch, so only fetch when the target commit is really missing.
        let commitExists = false;
        try {
          await window.electronAPI.gitCommand(`cat-file -e ${target}^{commit}`, settings);
          commitExists = true;
        } catch (_error) {
          addLog(t('app.switchCommitMissing', { version: version.id }), 'info');
          try {
            await window.electronAPI.gitCommand(`fetch origin ${target}`, settings);
          } catch (_fetchError) {
            // Some servers refuse requests for unadvertised objects; fall back
            // to the full tag fetch in that case.
            await window.electronAPI.gitCommand('fetch origin --tags', settings);
          }
          try {
            await window.electronAPI.gitCommand(`cat-file -e ${target}^{commit}`, settings);
            commitExists = true;
          } catch (_stillMissing) { /* reported below */ }
        }
        if (!commitExists) {
          throw new Error(t('app.switchCommitUnknown', { version: version.id }));
        }

        addLog(t('app.switchCheckout', { target }), "info");
        await window.electronAPI.gitCommand(`checkout ${target}`, settings);

        addLog(t('app.switchDone'), 'system');

        // Re-fetch local version info after checkout
        try {
          console.log('[Version Update] Re-fetching local version info...');

          // Get short hash
          const shortHashResult = await window.electronAPI.gitCommand('rev-parse --short HEAD', settings);
          const shortHash = shortHashResult?.trim() || version.id;

          // Get full hash
          const fullHashResult = await window.electronAPI.gitCommand('rev-parse HEAD', settings);
          const fullHash = fullHashResult?.trim() || '';

          // Get date
          const dateResult = await window.electronAPI.gitCommand('log -1 --format=%ci', settings);
          let formattedDate = '';
          if (dateResult) {
            const isoDate = dateResult.trim();
            const date = new Date(isoDate);
            formattedDate = date.toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-');
          }

          console.log(`[Version Update] New version: ${shortHash} (${fullHash}) - ${formattedDate}`);

          setCurrentVersionId(shortHash);
          setLocalComfyVersion({
            hash: shortHash,
            fullHash: fullHash,
            date: formattedDate
          });

          addLog(t('app.switchUpdated', { version: shortHash }), 'system');
          setNotice({ text: t('app.switchNotice', { version: shortHash }), tone: 'success' });
        } catch (error) {
          console.error('[Version Update] Failed to refresh version info:', error);
          setCurrentVersionId(version.id);
        }

        // The dependency set of the new version is the launcher's job, not
        // the user's: sync it in the background while they carry on.
        try {
          const result = await window.electronAPI.runUpdateScript();
          if (result && !result.success && result.message) {
            addLog(t('app.depsSkipped', { message: result.message }), 'info');
          }
        } catch (depError) {
          addLog(t('app.depsFailed', { message: String(depError) }), 'error');
        }
      } else {
        setTimeout(() => {
          addLog(t('app.demoSwitched'), 'system');
          setCurrentVersionId(version.id);
          setIsUpdating(false);
        }, 2000);
        return;
      }
    } catch (e) {
      addLog(t('app.operationFailed', { message: String(e) }), 'error');
      setNotice({ text: String(e), tone: 'error' });
    } finally {
      updatingRef.current = false;
      setIsUpdating(false);
    }
  }, [addLog, settings, t]);

  // --- Sidebar sliding indicator: a pill that glides to the active item, plus a
  //     fainter one that follows the cursor (the "pushed over" flow). Positions are
  //     measured from the buttons via getBoundingClientRect so it stays correct even
  //     though the bottom group is separated from the top by a flex spacer. ---
  const railRef = useRef<HTMLDivElement>(null);
  const navItemRefs = useRef(new Map<string, HTMLButtonElement>());
  const [navActiveTop, setNavActiveTop] = useState<number | null>(null);
  // 悬停层：位置(navHoverTop)与可见(navHoverOn)分开——移出侧栏时只在原位淡出，
  // 不滑回选中位（否则淡出途中会「扫回」当前页那一格，像回弹，反而更卡）。
  const [navHoverTop, setNavHoverTop] = useState(0);
  const [navHoverOn, setNavHoverOn] = useState(false);

  const registerNavItem = (id: string) => (el: HTMLButtonElement | null) => {
    if (el) navItemRefs.current.set(id, el);
    else navItemRefs.current.delete(id);
  };

  const measureNavTop = (id: string) => {
    const rail = railRef.current;
    const el = navItemRefs.current.get(id);
    if (!rail || !el) return null;
    return el.getBoundingClientRect().top - rail.getBoundingClientRect().top;
  };

  const handleNavHover = (id: string) => {
    const top = measureNavTop(id);
    if (top != null) {
      setNavHoverTop(top);
      setNavHoverOn(true);
    }
  };
  const handleNavLeave = () => setNavHoverOn(false);

  useLayoutEffect(() => {
    const update = () => setNavActiveTop(measureNavTop(currentTab));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [currentTab]);

  const renderContent = () => {
    switch (currentTab) {
      case 'dashboard':
        return (
          <Dashboard
            status={status}
            mode={mode}
            comfyVersion={localComfyVersion}
            launcherVersion={launcherVersion}
            onToggleMode={setMode}
            onStart={handleStart}
            onStop={handleStop}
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
            onProxyToggle={(enabled) => {
              const newSettings = { ...settings, useGitHubProxy: enabled };
              setSettings(newSettings);
              if (window.electronAPI) window.electronAPI.saveSettings(newSettings);
              addLog(t(enabled ? 'app.proxyEnabled' : 'app.proxyDisabled'), 'system');
            }}
            localVersion={localComfyVersion}
            settings={settings}
            comfyRunning={status === AppStatus.RUNNING || status === AppStatus.STARTING}
            onNotify={(text, tone) => setNotice({ text, tone: tone || 'info' })}
          />
        );
      case 'maintenance':
        return (
          <MaintenancePage
            settings={settings}
            onSaveSettings={(next) => {
              setSettings(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
              if (window.electronAPI) window.electronAPI.saveSettings(next);
            }}
            onNotify={(text, tone) => setNotice({ text, tone: tone || 'info' })}
            onOpenSettings={() => setCurrentTab('settings')}
          />
        );
      case 'appearance':
        return <AppearancePage />;
      case 'settings':
        return <Settings settings={settings} onSave={(s) => {
          // Keep the previous object identity when nothing changed, otherwise
          // the settings form would echo the value back and re-save forever.
          setSettings(prev => (JSON.stringify(prev) === JSON.stringify(s) ? prev : s));
          if (window.electronAPI) window.electronAPI.saveSettings(s);
        }} />;
      case 'resources':
        return <ResourcesPage settings={settings} onViewLogs={() => setCurrentTab('console')} />;
      case 'about':
        return <About version={launcherVersion.version} />;
      default:
        return null;
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-surface-page text-ink-bright overflow-hidden">
      {/* Custom Title Bar — double height so the product name reads as a header */}
      <div className="h-16 bg-surface-inset text-ink flex items-center justify-between px-6 shrink-0 select-none" style={{ ...chromeTokens, WebkitAppRegion: 'drag' } as any}>
        <div className="flex items-center gap-3">
          <span className="text-[17px] font-semibold tracking-wide text-ink-bright">{t('app.title')}</span>
          <span className="rounded-md border border-line bg-surface-card px-2 py-0.5 text-[11px] tabular-nums text-ink-muted">
            V{launcherVersion.version}
          </span>
        </div>
        <div className="flex items-center gap-1" style={{ WebkitAppRegion: 'no-drag' } as any}>
          <button
            onClick={() => { void window.electronAPI?.minimizeWindow?.(); }}
            className="w-10 h-9 rounded-md flex items-center justify-center text-ink-muted hover:bg-wash hover:text-ink-bright transition-colors"
            title={t('window.minimize')}
            aria-label={t('window.minimize')}
          >
            <Minus size={16} />
          </button>
          <button
            onClick={() => {
              void window.electronAPI?.maximizeWindow?.();
            }}
            className="w-10 h-9 rounded-md flex items-center justify-center text-ink-muted hover:bg-wash hover:text-ink-bright transition-colors"
            title={t('window.maximize')}
            aria-label={t('window.maximize')}
          >
            <Square size={13} />
          </button>
          <button
            onClick={() => {
              void window.electronAPI?.closeWindow?.();
            }}
            className="w-10 h-9 rounded-md flex items-center justify-center text-ink-muted hover:bg-red-600 hover:text-[#FBF7F2] transition-colors"
            title={t('window.close')}
            aria-label={t('window.close')}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex overflow-hidden">
        {/* Compact Sidebar */}
        <div ref={railRef} className="w-[88px] bg-surface-inset text-ink flex flex-col items-center pt-2 gap-1 relative" style={chromeTokens}>
          {/* Hover highlight — follows the cursor between items. */}
          <div
            aria-hidden
            className="pointer-events-none absolute left-1/2 z-0 h-[72px] w-[72px] rounded-lg transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{ transform: `translate(-50%, ${navHoverTop}px)`, opacity: navHoverOn ? 1 : 0, backgroundColor: 'var(--wash)' }}
          />
          {/* Active pill — glides to the selected item. */}
          <div
            aria-hidden
            className="pointer-events-none absolute left-1/2 z-0 h-[72px] w-[72px] rounded-lg transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{ transform: `translate(-50%, ${navActiveTop ?? 0}px)`, opacity: navActiveTop != null ? 1 : 0, backgroundColor: 'var(--nav-active-bg)' }}
          />
          {/* Navigation Items */}
          <NavItem
            icon={<Play size={20} />}
            label={t('sidebar.dashboardShort')}
            id="dashboard"
            active={currentTab === 'dashboard'}
            onClick={() => setCurrentTab('dashboard')}
            register={registerNavItem('dashboard')}
            onHover={handleNavHover}
            onLeave={handleNavLeave}
          />
          <NavItem
            icon={<Terminal size={20} />}
            label={t('sidebar.console')}
            id="console"
            active={currentTab === 'console'}
            onClick={() => setCurrentTab('console')}
            register={registerNavItem('console')}
            onHover={handleNavHover}
            onLeave={handleNavLeave}
          />
          <NavItem
            icon={<Layers size={20} />}
            label={t('sidebar.versionsShort')}
            id="versions"
            active={currentTab === 'versions'}
            onClick={() => setCurrentTab('versions')}
            register={registerNavItem('versions')}
            onHover={handleNavHover}
            onLeave={handleNavLeave}
          />
          <NavItem
            icon={<Boxes size={20} />}
            label={t('sidebar.resources')}
            id="resources"
            active={currentTab === 'resources'}
            onClick={() => setCurrentTab('resources')}
            register={registerNavItem('resources')}
            onHover={handleNavHover}
            onLeave={handleNavLeave}
          />
          <NavItem
            icon={<Wrench size={20} />}
            label={t('sidebar.maintenance')}
            id="maintenance"
            active={currentTab === 'maintenance'}
            onClick={() => setCurrentTab('maintenance')}
            register={registerNavItem('maintenance')}
            onHover={handleNavHover}
            onLeave={handleNavLeave}
          />
          <NavItem
            icon={<SettingsIcon size={20} />}
            label={t('sidebar.settingsShort')}
            id="settings"
            active={currentTab === 'settings'}
            onClick={() => setCurrentTab('settings')}
            register={registerNavItem('settings')}
            onHover={handleNavHover}
            onLeave={handleNavLeave}
          />

          {/* Spacer */}
          <div className="flex-1" />

          {/* Appearance sits with the other chrome-level controls rather than
              in the page list: it changes how every page looks. */}
          <NavItem
            icon={<Palette size={20} />}
            label={t('sidebar.appearance')}
            id="appearance"
            active={currentTab === 'appearance'}
            onClick={() => setCurrentTab('appearance')}
            register={registerNavItem('appearance')}
            onHover={handleNavHover}
            onLeave={handleNavLeave}
          />

<NavItem
            icon={<HelpCircle size={20} />}
            label={t('sidebar.about')}
            id="about"
            active={currentTab === 'about'}
            onClick={() => setCurrentTab('about')}
            register={registerNavItem('about')}
            onHover={handleNavHover}
            onLeave={handleNavLeave}
          />
          <div className="h-2" />
        </div>

        {/* Content Area */}
        <div className={`ui-canvas${fullDark ? ' is-dark' : ''} flex-1 overflow-hidden relative`} style={canvasTokens}>
          {/* Key on currentTab: switching tabs remounts this wrapper, which
              replays `.ui-page-enter` (soft rise + fade). Reduced-motion users
              see an instant swap — the global media block zeroes animation. */}
          <div key={currentTab} className="ui-page-enter h-full w-full">
            {renderContent()}
          </div>
        </div>
      </div>


      {/* Crash notice: the launcher is exactly the tool users reach for after
          a crash, so offer the next action instead of silently going idle. */}
      {crashed && (
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-50 animate-fade-up">
          <div className="flex items-center gap-3 rounded-lg border border-red-600/40 bg-surface-card/90 backdrop-blur-md px-4 py-3 shadow-xl">
            <AlertCircle size={18} className="text-red-400" />
            <span className="text-sm text-ink">{t('app.comfyCrashed')}</span>
            <button onClick={handleStart} className="ui-btn-primary px-3 py-1.5">{t('app.restart')}</button>
            <button
              onClick={() => { setCrashed(false); setCurrentTab('console'); }}
              className="ui-btn-ghost px-3 py-1.5"
            >
              {t('app.viewLogs')}
            </button>
          </div>
        </div>
      )}

      {/* Undo for the destructive "clear console" action */}
      {clearedSnapshot && (
        <div className="absolute bottom-6 left-6 z-50 animate-fade-up">
          <div className="flex items-center gap-3 rounded-lg border border-line bg-surface-card/90 backdrop-blur-md px-4 py-2.5 shadow-lg">
            <span className="text-sm text-ink-soft">{t('console.cleared')}</span>
            <button onClick={handleUndoClear} className="ui-btn-secondary px-3 py-1.5">
              <Undo2 size={13} />
              {t('common.undo')}
            </button>
          </div>
        </div>
      )}

      {/* Transient feedback for actions that happen in the background. Sits
          below the 64px title bar so it never covers the window buttons, and
          counts itself out over five seconds. */}
      {notice && (
        <div className="absolute top-20 right-6 z-50 animate-fade-up">
          <div
            className={`flex items-start gap-2 rounded-lg border px-4 py-2 text-sm shadow-lg backdrop-blur-md ${
              notice.tone === 'error'
                ? 'border-red-600/40 bg-surface-card/90 text-red-300'
                : notice.tone === 'success'
                  ? 'border-green-600/40 bg-surface-card/90 text-green-300'
                  : 'border-line bg-surface-card/90 text-ink'
            }`}
          >
            {notice.tone === 'error' ? <AlertCircle size={15} className="mt-0.5 shrink-0" /> : notice.tone === 'success' ? <CheckCircle2 size={15} className="mt-0.5 shrink-0" /> : <Info size={15} className="mt-0.5 shrink-0" />}
            <span className="max-w-[420px] break-words leading-5" title={notice.text}>{notice.text}</span>
            <span className="ml-1 shrink-0 pt-px text-[11px] tabular-nums text-ink-faint">{noticeSeconds}s</span>
            <button onClick={() => setNotice(null)} className="shrink-0 text-ink-faint hover:text-ink-soft transition-colors" aria-label={t('common.cancel')}>
              <X size={14} />
            </button>
          </div>
          <div className="mt-1 h-0.5 overflow-hidden rounded-full bg-surface-hover/60">
            <div
              className={`h-full origin-left transition-[width] duration-200 ease-linear ${
                notice.tone === 'error' ? 'bg-red-500/70' : notice.tone === 'success' ? 'bg-green-500/70' : 'bg-gray-400/70'
              }`}
              style={{ width: `${(noticeSeconds / NOTICE_SECONDS) * 100}%` }}
            />
          </div>
        </div>
      )}

      {/* Close prompt: quit, park in the tray, or cancel; optionally remembered. */}
      {closeDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-backdrop-in"
          onClick={() => setCloseDialog(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('app.closeTitle')}
            className="w-[460px] rounded-xl border border-line bg-surface-card shadow-2xl animate-modal-in"
            onClick={event => event.stopPropagation()}
          >
            <div className="px-5 pt-4">
              <div className="text-base font-semibold text-ink">{t('app.closeTitle')}</div>
              <div className="mt-1 text-sm text-ink-muted">{t('app.closeHint')}</div>
            </div>
            <div className="px-5 py-4">
              <label className="flex cursor-pointer select-none items-center gap-2 text-sm text-ink-soft">
                <input
                  type="checkbox"
                  checked={closeRemember}
                  onChange={event => setCloseRemember(event.target.checked)}
                  className="h-4 w-4 accent-brand"
                />
                {t('app.closeRemember')}
              </label>
            </div>
            <div className="flex items-center gap-2 px-5 pb-5">
              <button autoFocus onClick={() => chooseCloseAction('quit')} className="ui-btn-primary flex-1 px-4 py-2">
                {t('app.closeQuit')}
              </button>
              <button onClick={() => chooseCloseAction('tray')} className="ui-btn-secondary flex-1 px-4 py-2">
                {t('app.closeTray')}
              </button>
              <button onClick={() => chooseCloseAction('cancel')} className="ui-btn-secondary flex-1 px-4 py-2">
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Replaces every native title tooltip; see components/TooltipLayer.tsx. */}
      <TooltipLayer />
    </div>
  );
};

// Compact Navigation Item Component
const NavItem: React.FC<{
  id: string;
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
  register: (el: HTMLButtonElement | null) => void;
  onHover: (id: string) => void;
  onLeave: () => void;
}> = ({ id, icon, label, active, onClick, register, onHover, onLeave }) => {
  return (
    <button
      ref={register}
      onClick={onClick}
      onMouseEnter={() => onHover(id)}
      onMouseLeave={onLeave}
      aria-current={active ? 'page' : undefined}
      className={`
        relative z-10 w-[72px] h-[72px] flex flex-col items-center justify-center gap-2 rounded-lg
        border border-transparent transition-[color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95
        ${active ? 'text-[var(--nav-active-fg)]' : 'hover:text-ink-bright'}
      `}
    >
      <div className={`text-xl transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${active ? 'scale-110' : 'scale-100'}`}>{icon}</div>
      <span className="text-[14px] font-medium leading-none">{label}</span>
    </button>
  );
};

export default App;

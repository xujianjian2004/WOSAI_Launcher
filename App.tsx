import React, { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import { Play, Terminal, Layers, Settings as SettingsIcon, Boxes, Palette, Globe, AlertCircle, CheckCircle2, Info, X, Undo2, Minus, Square, Wrench } from 'lucide-react';
import { useTranslation } from './i18n';
import buildInfo from './build-info.json';
import { Dashboard } from './components/Dashboard';
import { Versions } from './components/Versions';
import { Settings } from './components/Settings';
import { Console } from './components/Console';
import { MaintenancePage } from './components/MaintenancePage';
import { AppearancePage } from './components/AppearancePage';
import { ResourcesPage } from './components/ResourcesPage';
import { AppStatus, RunMode, LogEntry, AppSettings, TabView, VersionInfo } from './types';
import { themeById, workspaceTokens } from './services/theme';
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
  // The rail and the title bar share the calm rail tone of the workspace, so the
  // frame stays identifiable without turning half the window into one colour.
  const chromeTokens = useMemo<React.CSSProperties>(() => {
    const chrome = (canvasTokens as Record<string, string>)['--chrome'];
    return { '--chrome': chrome, backgroundColor: 'var(--chrome)' } as React.CSSProperties;
  }, [canvasTokens]);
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
          addLog(`版本检测失败: ${e?.message || String(e)}`, 'error');
        }
      } else {
        setLocalComfyVersion({ hash: 'Demo-Mode', fullHash: '', date: '2025-01-01' });
      }
    };
    fetchLocalInfo();
  }, []);  // 只在挂载时执行一次，避免 settings 变化导致重复调用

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
      addLog("正在浏览器演示模式下运行 (未连接后端)", 'error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Empty dependencies - only run once on mount

  const handleStart = async () => {
    if (status === AppStatus.RUNNING || status === AppStatus.STARTING) return;

    setCrashed(false);
    setNotice(null);
    setStatus(AppStatus.STARTING);
    try {
      if (window.electronAPI) {
        await window.electronAPI.startComfy(settings, mode);
      } else {
        addLog("模拟启动...", 'system');
        setTimeout(() => {
          addLog("ComfyUI server started on port 8188", "info");
          setStatus(AppStatus.RUNNING);
        }, 1000);
      }
    } catch (e) {
      setStatus(AppStatus.STOPPED);
      addLog(`启动出错: ${e}`, 'error');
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
      addLog("正在打开终端环境...", "system");
      await window.electronAPI.openTerminal(settings);
    } else {
      alert("请在桌面版中使用此功能");
    }
  };


  const handleVersionUpdate = useCallback(async (version: VersionInfo) => {
    if (updatingRef.current) return;
    updatingRef.current = true;
    setIsUpdating(true);
    // REMOVED: setCurrentTab('console');  <-- Requested change: Don't jump pages

    try {
      addLog(`准备切换到版本: ${version.id}`, 'system');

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
          addLog(`提交 ${version.id} 不在本地仓库，尝试从远端获取...`, 'info');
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
          throw new Error(`提交 ${version.id} 不在当前仓库中。版本列表与 Git 远端不一致，请点击"刷新列表"后重试。`);
        }

        addLog(`执行: git checkout ${target}...`, "info");
        await window.electronAPI.gitCommand(`checkout ${target}`, settings);

        addLog('版本切换成功!', 'system');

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

          addLog(`当前版本已更新: ${shortHash}`, 'system');
          setNotice({ text: `已切换到版本 ${shortHash}`, tone: 'success' });
        } catch (error) {
          console.error('[Version Update] Failed to refresh version info:', error);
          setCurrentVersionId(version.id);
        }

        // The dependency set of the new version is the launcher's job, not
        // the user's: sync it in the background while they carry on.
        try {
          const result = await window.electronAPI.runUpdateScript();
          if (result && !result.success && result.message) {
            addLog(`依赖同步未执行: ${result.message}`, 'info');
          }
        } catch (depError) {
          addLog(`依赖同步失败: ${depError}`, 'error');
        }
      } else {
        setTimeout(() => {
          addLog('模拟切换成功', 'system');
          setCurrentVersionId(version.id);
          setIsUpdating(false);
        }, 2000);
        return;
      }
    } catch (e) {
      addLog(`操作失败: ${e}`, 'error');
      setNotice({ text: String(e), tone: 'error' });
    } finally {
      updatingRef.current = false;
      setIsUpdating(false);
    }
  }, [addLog, settings]);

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
              addLog(`GitHub代理已${enabled ? '启用' : '关闭'}`, 'system');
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
      default:
        return null;
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-gray-900 text-gray-100 overflow-hidden">
      {/* Custom Title Bar — double height so the product name reads as a header */}
      <div className="h-16 flex items-center justify-between px-6 shrink-0 select-none" style={{ ...chromeTokens, WebkitAppRegion: 'drag' } as any}>
        <div className="flex items-center gap-3">
          <span className="text-[17px] font-semibold tracking-wide text-gray-100">{t('app.title')}</span>
          <span className="rounded-md border border-gray-700 bg-gray-800 px-2 py-0.5 text-[11px] tabular-nums text-gray-400">
            V{launcherVersion.version}
          </span>
        </div>
        <div className="flex items-center gap-1" style={{ WebkitAppRegion: 'no-drag' } as any}>
          <button
            onClick={() => {
              if (window.electronAPI && (window.electronAPI as any).minimizeWindow) {
                (window.electronAPI as any).minimizeWindow();
              }
            }}
            className="w-10 h-9 rounded-md flex items-center justify-center text-gray-400 hover:bg-wash hover:text-gray-100 transition-colors"
            title={t('window.minimize')}
            aria-label={t('window.minimize')}
          >
            <Minus size={16} />
          </button>
          <button
            onClick={() => {
              if (window.electronAPI && (window.electronAPI as any).maximizeWindow) {
                (window.electronAPI as any).maximizeWindow();
              }
            }}
            className="w-10 h-9 rounded-md flex items-center justify-center text-gray-400 hover:bg-wash hover:text-gray-100 transition-colors"
            title={t('window.maximize')}
            aria-label={t('window.maximize')}
          >
            <Square size={13} />
          </button>
          <button
            onClick={() => {
              if (window.electronAPI && (window.electronAPI as any).closeWindow) {
                (window.electronAPI as any).closeWindow();
              }
            }}
            className="w-10 h-9 rounded-md flex items-center justify-center text-gray-400 hover:bg-red-600 hover:text-white transition-colors"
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
        <div className="w-[88px] flex flex-col items-center pt-2 gap-1" style={chromeTokens}>
          {/* Navigation Items */}
          <NavItem
            icon={<Play size={20} />}
            label={t('sidebar.dashboardShort')}
            active={currentTab === 'dashboard'}
            onClick={() => setCurrentTab('dashboard')}
          />
          <NavItem
            icon={<Terminal size={20} />}
            label={t('sidebar.console')}
            active={currentTab === 'console'}
            onClick={() => setCurrentTab('console')}
          />
          <NavItem
            icon={<Layers size={20} />}
            label={t('sidebar.versionsShort')}
            active={currentTab === 'versions'}
            onClick={() => setCurrentTab('versions')}
          />
          <NavItem
            icon={<Wrench size={20} />}
            label={t('sidebar.maintenance')}
            active={currentTab === 'maintenance'}
            onClick={() => setCurrentTab('maintenance')}
          />
          <NavItem
            icon={<SettingsIcon size={20} />}
            label={t('sidebar.settingsShort')}
            active={currentTab === 'settings'}
            onClick={() => setCurrentTab('settings')}
          />
          <NavItem
            icon={<Boxes size={20} />}
            label={t('sidebar.resources')}
            active={currentTab === 'resources'}
            onClick={() => setCurrentTab('resources')}
          />

          {/* Spacer */}
          <div className="flex-1" />

          {/* Language Toggle */}
          <LanguageToggleButton />

          {/* Appearance sits with the other chrome-level controls rather than
              in the page list: it changes how every page looks. */}
          <NavItem
            icon={<Palette size={20} />}
            label={t('sidebar.appearance')}
            active={currentTab === 'appearance'}
            onClick={() => setCurrentTab('appearance')}
          />
          <div className="h-2" />
        </div>

        {/* Content Area */}
        <div className="ui-canvas flex-1 overflow-hidden relative" style={canvasTokens}>
          {renderContent()}
        </div>
      </div>

      {/* Crash notice: the launcher is exactly the tool users reach for after
          a crash, so offer the next action instead of silently going idle. */}
      {crashed && (
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-50 animate-fade-up">
          <div className="flex items-center gap-3 rounded-lg border border-red-600/40 bg-gray-800 px-4 py-3 shadow-xl">
            <AlertCircle size={18} className="text-red-400" />
            <span className="text-sm text-gray-200">{t('app.comfyCrashed')}</span>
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
          <div className="flex items-center gap-3 rounded-lg border border-gray-700 bg-gray-800 px-4 py-2.5 shadow-lg">
            <span className="text-sm text-gray-300">{t('console.cleared')}</span>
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
            className={`flex items-start gap-2 rounded-lg border px-4 py-2 text-sm shadow-lg ${
              notice.tone === 'error'
                ? 'border-red-600/40 bg-gray-800 text-red-300'
                : notice.tone === 'success'
                  ? 'border-green-600/40 bg-gray-800 text-green-300'
                  : 'border-gray-700 bg-gray-800 text-gray-200'
            }`}
          >
            {notice.tone === 'error' ? <AlertCircle size={15} className="mt-0.5 shrink-0" /> : notice.tone === 'success' ? <CheckCircle2 size={15} className="mt-0.5 shrink-0" /> : <Info size={15} className="mt-0.5 shrink-0" />}
            <span className="max-w-[420px] break-words leading-5" title={notice.text}>{notice.text}</span>
            <span className="ml-1 shrink-0 pt-px text-[11px] tabular-nums text-gray-500">{noticeSeconds}s</span>
            <button onClick={() => setNotice(null)} className="shrink-0 text-gray-500 hover:text-gray-300 transition-colors" aria-label={t('common.cancel')}>
              <X size={14} />
            </button>
          </div>
          <div className="mt-1 h-0.5 overflow-hidden rounded-full bg-gray-700/60">
            <div
              className={`h-full origin-left transition-[width] duration-200 ease-linear ${
                notice.tone === 'error' ? 'bg-red-500/70' : notice.tone === 'success' ? 'bg-green-500/70' : 'bg-gray-400/70'
              }`}
              style={{ width: `${(noticeSeconds / NOTICE_SECONDS) * 100}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
};

// Language Toggle Button Component
const LanguageToggleButton: React.FC = () => {
  const { language, setLanguage } = useTranslation();
  return (
    <button
      onClick={() => setLanguage(language === 'zh' ? 'en' : 'zh')}
      className="w-[72px] h-[72px] flex flex-col items-center justify-center gap-1 rounded-lg transition-[background-color,color,transform] duration-150 active:scale-95 text-gray-400 hover:bg-gray-800 hover:text-gray-200"
      title={language === 'zh' ? 'Switch to English' : '切换到中文'}
    >
      <Globe size={20} />
      <span className="text-xs font-medium">{language === 'zh' ? 'EN' : '中文'}</span>
    </button>
  );
};

// Compact Navigation Item Component
const NavItem: React.FC<{
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}> = ({ icon, label, active, onClick }) => {
  return (
    <button
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={`
        w-[72px] h-[72px] flex flex-col items-center justify-center gap-1 rounded-lg
        transition-[background-color,border-color,color,transform] duration-150 active:scale-95
        ${active
          ? 'bg-purple-600/20 text-purple-400 border border-purple-500/30'
          : 'text-gray-400 border border-transparent hover:bg-wash hover:text-gray-200'
        }
      `}
    >
      <div className="text-xl">{icon}</div>
      <span className="text-[13px] font-medium leading-none">{label}</span>
    </button>
  );
};

export default App;

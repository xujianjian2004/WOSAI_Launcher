const { app, BrowserWindow, ipcMain, dialog, nativeTheme, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn, exec, execFile } = require('child_process');
const environment = require('./environment.cjs');
const { createLineDecoder, sanitizeLogText } = require('./encoding.cjs');

/**
 * Get the launcher directory path
 * - Development: launcher/electron -> launcher
 * - Packaged NSIS: win-unpacked/resources -> win-unpacked (use process.resourcesPath)
 * - Packaged Portable: uses PORTABLE_EXECUTABLE_DIR environment variable
 */
function getLauncherDir() {
  if (app.isPackaged) {
    // For portable exe, Electron sets PORTABLE_EXECUTABLE_DIR to the actual exe location
    // This is more reliable than app.getPath('exe') which can return the temp extraction path
    const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
    if (portableDir) {
      console.log('[Path] Using PORTABLE_EXECUTABLE_DIR:', portableDir);
      return portableDir;
    }

    // Fallback for NSIS installer or if PORTABLE_EXECUTABLE_DIR is not set
    const exePath = app.getPath('exe');
    console.log('[Path] Using exe path:', path.dirname(exePath));
    return path.dirname(exePath);
  } else {
    // In development, __dirname is launcher/electron
    return path.join(__dirname, '..');
  }
}


// 缓存 ComfyUI 目录路径，避免重复检测和日志输出（仅用于自动检测）
let _cachedComfyDir = null;

/**
 * Read the optional ComfyUI install root override from launcher-settings.json.
 * This lets the launcher manage a ComfyUI Desktop install that is not placed
 * next to the launcher executable (e.g. D:\Comfy-Desktop\ComfyUI-Installs\ComfyUI).
 */
function readConfiguredComfyDir(fs) {
  try {
    const configPath = path.join(getLauncherDir(), 'launcher-settings.json');
    if (fs.existsSync(configPath)) {
      const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      return typeof config.comfyDir === 'string' ? config.comfyDir.trim() : '';
    }
  } catch (error) {
    console.error('[Path] Failed to read comfyDir setting:', error);
  }
  return '';
}

/**
 * Get the ComfyUI install root (the directory that contains `ComfyUI/`).
 *
 * - Explicit `comfyDir` setting wins, so a Desktop install can be targeted
 *   from any launcher location.
 * - Otherwise auto-detect the launcher root / launcher subdirectory layout.
 *   Detection looks for `ComfyUI/main.py`, not just a folder named "ComfyUI",
 *   because Desktop installs are themselves often named "ComfyUI".
 */
function getComfyDir(settings) {
  const fs = require('fs');
  const launcherDir = getLauncherDir();
  const configured = (settings && typeof settings.comfyDir === 'string' && settings.comfyDir.trim())
    ? settings.comfyDir.trim()
    : readConfiguredComfyDir(fs);

  if (configured) {
    const configuredPath = path.resolve(configured);
    const usable = environment.looksLikeComfyRoot(configuredPath, fs) ||
      environment.isDir(fs, path.join(configuredPath, 'ComfyUI'));
    if (usable) {
      // Also accepts the ComfyUI source folder and normalizes it to its parent.
      return environment.resolveComfyDir(launcherDir, configured, fs);
    }
  }

  if (_cachedComfyDir) {
    return _cachedComfyDir;
  }

  console.log('[Path] Detecting ComfyUI location...');
  console.log('[Path] Launcher dir:', launcherDir);
  console.log('[Path] Parent dir:', path.dirname(launcherDir));
  if (configured) {
    console.warn('[Path] Configured comfyDir is not a valid install root, ignoring:', configured);
  }

  _cachedComfyDir = environment.resolveComfyDir(launcherDir, '', fs);
  console.log('[Path] Using ComfyUI root:', _cachedComfyDir);
  return _cachedComfyDir;
}

/**
 * Resolved interpreter / git information for the current environment.
 */
function describeEnvironment(comfyDir, settings) {
  return environment.describe(comfyDir, settings || {}, require('fs'), process.env);
}

// Keep a global reference of the window object and ComfyUI process
let mainWindow;
let comfyProcess = null;

// Close-to-tray / quit prompt. `isQuitting` marks a real quit in progress so the
// window close handler stops intercepting it; `tray` is created lazily the first
// time the window is hidden to it; `closeActionPreference` is the remembered
// choice ('quit' | 'tray' | null) that skips the prompt on later closes.
let isQuitting = false;
let tray = null;
let closeActionPreference = null;

// The window paints its own background before the renderer has any tokens, so
// the colour the interface last asked for is remembered between launches.
let lastWindowBackground = null;

function windowConfigFile() {
  return path.join(getLauncherDir(), '.launcher', 'window.json');
}

function readWindowConfig() {
  try { return JSON.parse(fs.readFileSync(windowConfigFile(), 'utf8')) || {}; }
  catch (_error) { return {}; }
}

// A development checkout keeps no runtime state of its own, so the merged
// window.json is only written from a packaged build; in-memory values still work
// for the current session.
function updateWindowConfig(patch) {
  if (!app.isPackaged) return;
  try {
    const file = windowConfigFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ ...readWindowConfig(), ...patch }) + '\n', 'utf8');
  } catch (_error) { /* cosmetic only: a read-only directory still runs */ }
}

function readWindowBackground() {
  const saved = readWindowConfig().background;
  if (/^#[0-9a-f]{6}$/i.test(saved)) return saved;
  return nativeTheme.shouldUseDarkColors ? '#0a0e1a' : '#f2f2f2';
}

function rememberWindowBackground(background) {
  if (background === lastWindowBackground) return;
  lastWindowBackground = background;
  updateWindowConfig({ background });
}

// The remembered close choice ('quit' | 'tray' | null). Kept in memory so it
// works within a session even in development, and persisted when packaged.
function writeCloseAction(action) {
  closeActionPreference = action;
  updateWindowConfig({ closeAction: action });
}

function trayIcon() {
  const iconPath = path.join(__dirname, '../public/icon.ico');
  const image = nativeImage.createFromPath(iconPath);
  return image.isEmpty() ? nativeImage.createEmpty() : image;
}

// The tray is created on demand (first minimize-to-tray) so there is no icon in
// the notification area unless the user actually parked the window there.
function ensureTray() {
  if (tray) return tray;
  tray = new Tray(trayIcon());
  tray.setToolTip('WOSAI 万象启动器');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '显示主界面', click: showFromTray },
    { type: 'separator' },
    { label: '退出', click: quitApp }
  ]));
  // A single click brings the parked window back.
  tray.on('click', showFromTray);
  return tray;
}

function showFromTray() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
  }
}

function hideToTray() {
  ensureTray();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
}

// A real quit: stop intercepting the close, then close the window so the normal
// teardown (kill ComfyUI, window-all-closed) runs.
function quitApp() {
  isQuitting = true;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
  else app.quit();
}

function createWindow() {
  // Create the browser window
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 1000,
    minHeight: 700,
    frame: false,
    backgroundColor: readWindowBackground(),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs')
    },
    icon: path.join(__dirname, '../public/icon.ico'),
    title: 'WOSAI 万象启动器'
  });

  // Load the app
  // Use app.isPackaged to detect if running from packaged app (more reliable than NODE_ENV)
  const isDev = !app.isPackaged;

  console.log('[Main] isDev:', isDev);
  console.log('[Main] __dirname:', __dirname);

  if (isDev) {
    // Development mode: load from Vite dev server. The explicit /index.html is
    // required because the config uses a relative base ('./'), for which the
    // dev server answers "/" with 404.
    const devServerUrl = 'http://127.0.0.1:5174/index.html';

    mainWindow.loadURL(devServerUrl).catch(err => {
      console.error('Failed to load dev server:', err);
      console.log('Make sure Vite dev server is running at http://127.0.0.1:5174');
    });

    // Open DevTools in development (disabled - use Ctrl+Shift+I to open manually)
    // mainWindow.webContents.openDevTools();
  } else {
    // Production mode: load from built files
    const indexPath = path.join(__dirname, '../dist/index.html');
    console.log('[Main] Loading production file:', indexPath);
    mainWindow.loadFile(indexPath).catch(err => {
      console.error('[Main] Failed to load index.html:', err);
    });
  }

  // Decide what "close" means: a real quit lets it through; a remembered tray
  // choice parks the window; otherwise the renderer is asked to show the close
  // prompt. The node transaction must finish before any close is allowed.
  mainWindow.on('close', event => {
    if (isQuitting) return;
    if (psBridgeService.isBusy()) {
      event.preventDefault();
      sendLog('WOSAI-ComfyUI 正在安装或更新，请等待完成后再关闭启动器。', 'system');
      return;
    }
    if (closeActionPreference === 'tray') {
      event.preventDefault();
      hideToTray();
      return;
    }
    if (closeActionPreference === 'quit') return;
    event.preventDefault();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('close-requested');
  });

  // Handle window closed
  mainWindow.on('closed', () => {
    // Kill ComfyUI process if running (but NOT browser)
    if (comfyProcess) {
      console.log('Window closing, killing ComfyUI process...');
      const pid = comfyProcess.pid;

      if (process.platform === 'win32') {
        // Kill ONLY the specific python process, NOT the entire tree (which could include browser)
        try {
          // First kill just this process (no /t flag to avoid killing browser)
          exec(`taskkill /pid ${pid} /f`, (error) => {
            if (error) console.error('Failed to kill on close:', error);
          });

          // Cleanup related Python processes by command line filter
          setTimeout(() => {
            const comfyDir = getComfyDir();
            exec(`wmic process where "name='python.exe' and commandline like '%${comfyDir.replace(/\\/g, '\\\\')}%'" delete`, () => { });
          }, 500);
        } catch (e) {
          console.error('Cleanup error:', e);
        }
      } else {
        comfyProcess.kill('SIGKILL');
      }

      comfyProcess = null;
    }
    mainWindow = null;
  });

  // Handle navigation errors
  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription) => {
    console.error('Failed to load:', errorCode, errorDescription);
  });

  // Handle external links - open in system default browser
  const { shell } = require('electron');

  // Handle window.open() and target="_blank" links
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    console.log('[Main] External link clicked:', url);
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' }; // Prevent Electron from opening new window
  });

  // Handle navigation to external URLs
  mainWindow.webContents.on('will-navigate', (event, url) => {
    // Allow navigation to dev server or local files
    if ((isDev && new URL(url).origin === 'http://127.0.0.1:5174') || url.startsWith('file://')) {
      return;
    }
    // Open external URLs in default browser
    if (url.startsWith('http://') || url.startsWith('https://')) {
      console.log('[Main] Navigating to external URL:', url);
      event.preventDefault();
      shell.openExternal(url);
    }
  });
}



// Helper function to send logs to renderer
function sendLog(message, type = 'info') {
  if (mainWindow && mainWindow.webContents) {
    // Replace emoji / box-drawing characters that the monospace console has no
    // glyph for (rendered as "□?" tofu) with monospace-safe ASCII equivalents.
    mainWindow.webContents.send('log', { message: sanitizeLogText(message), type });
  }
}

// Notify the renderer about the ComfyUI process lifecycle so the UI never has
// to guess the state from log text.
function sendStatus(phase, detail = {}) {
  if (mainWindow && mainWindow.webContents) {
    mainWindow.webContents.send('comfy-status', { phase, ...detail });
  }
}

// Open external URL

// Config persistence
const configPath = path.join(getLauncherDir(), 'launcher-settings.json');

// Default settings
const defaultSettings = {
  comfyDir: '',
  pythonPath: '',
  gitPath: '',
  customArgs: '',
  useGitHubProxy: false,
  modelsPath: '',
  psPluginPath: '',
  // Network Settings Defaults
  useGithubMirror: false,
  githubMirrorUrl: 'https://ghproxy.net/',
  usePypiMirror: false,
  pypiMirrorUrl: 'https://pypi.tuna.tsinghua.edu.cn/simple',
  useHfMirror: false,
  hfMirrorUrl: 'https://hf-mirror.com'
};

// Merge settings coming from the UI with the saved configuration. Empty path
// fields in the UI must not erase a saved override (e.g. comfyDir) during a
// race with the initial settings load.
function mergeWithSavedSettings(settings) {
  const merged = getSettings();
  for (const [key, value] of Object.entries(settings || {})) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'string' && value.trim() === '' &&
        typeof merged[key] === 'string' && merged[key].trim() !== '') {
      continue;
    }
    merged[key] = value;
  }
  return merged;
}

// Helper: Get settings with defaults
function getSettings() {
  const fs = require('fs');
  try {
    if (fs.existsSync(configPath)) {
      const data = fs.readFileSync(configPath, 'utf-8');
      return { ...defaultSettings, ...JSON.parse(data) };
    }
  } catch (e) {
    console.error('Failed to load settings:', e);
  }
  return defaultSettings;
}



// Python environment inspection (environment page, P0 of the env/backup work).

function resolvePythonForSettings(settings) {
  const effectiveSettings = mergeWithSavedSettings(settings);
  const comfyDir = getComfyDir(effectiveSettings);
  const fs = require('fs');
  const info = describeEnvironment(comfyDir, effectiveSettings);
  return {
    effectiveSettings,
    comfyDir,
    info,
    pythonExe: info.python.executable,
    pythonReady: Boolean(info.python.executable) && fs.existsSync(info.python.executable)
  };
}







// ── Backup / restore / migrate (P2) ─────────────────────────────────────────

// ── Requirements health (P3) ────────────────────────────────────────────────

// App lifecycle
app.whenReady().then(() => {
  closeActionPreference = readWindowConfig().closeAction || null;
  createWindow();

  app.on('activate', () => {
    // On macOS, re-create window when dock icon is clicked
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

// Quit when all windows are closed
app.on('window-all-closed', () => {
  // ComfyUI is a child process; it must not outlive the launcher window.
  comfyIpc.stopForQuit();

  if (process.platform !== 'darwin') {
    app.quit();
    // Force exit to terminate all child processes (concurrently, vite, etc.)
    setTimeout(() => {
      process.exit(0);
    }, 500);
  }
});

// Get launcher version from package.json and build-info.json
ipcMain.handle('get-launcher-version', async () => {
  try {
    const fs = require('fs');

    // Try to read build-info.json first (generated during build)
    const buildInfoPath = path.join(__dirname, '../build-info.json');
    if (fs.existsSync(buildInfoPath)) {
      const buildInfo = JSON.parse(fs.readFileSync(buildInfoPath, 'utf-8'));
      console.log('[Launcher Version] From build-info.json:', buildInfo);
      return {
        version: buildInfo.version,
        buildDate: buildInfo.buildDate
      };
    }

    // Fallback: read package.json and use file mtime
    console.log('[Launcher Version] build-info.json not found, using package.json fallback');
    const packageJsonPath = path.join(__dirname, '../package.json');
    const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'));

    // Get package.json file stats for build date
    const stats = fs.statSync(packageJsonPath);
    const buildDate = stats.mtime;
    const formattedDate = buildDate.toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-');

    return {
      version: packageJson.version,
      buildDate: formattedDate
    };
  } catch (error) {
    console.error('Failed to read launcher version:', error);
    return {
      version: app.getVersion(),
      buildDate: ''
    };
  }
});

// WOSAI-ComfyUI plugin installation (public main source snapshots only).
const { createPSBridgeService } = require('./ps-bridge-service.cjs');
const psBridgeService = createPSBridgeService({
  getRoot: getComfyDir,
  getSettings,
  isComfyRunning: () => comfyIpc.isRunning(),
  log: message => sendLog(message, 'system'),
  onProgress: progress => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('ps-bridge-progress', progress);
  },
});
// ---------------------------------------------------------------- IPC surface
const registerWindowIpc = require('./ipc/window.cjs');
const comfyIpc = require('./ipc/comfy.cjs');
const registerSettingsIpc = require('./ipc/settings.cjs');
const registerEnvIpc = require('./ipc/env.cjs');
const registerBackupIpc = require('./ipc/backup.cjs');
const registerCustomNodesIpc = require('./ipc/custom-nodes.cjs');

const ipcContext = {
    sendLog,
    sendStatus,
    getSettings,
    mergeWithSavedSettings,
    getComfyDir,
    getLauncherDir,
    describeEnvironment,
    resolvePythonForSettings,
    psBridgeService,
    isComfyRunning: () => comfyIpc.isRunning(),
    isEnvBusy: () => registerEnvIpc.isRunning(),
    isBackupBusy: () => registerBackupIpc.isRunning(),
    getMainWindow: () => mainWindow,
    rememberWindowBackground,
};

registerWindowIpc(ipcContext);
comfyIpc(ipcContext);
registerSettingsIpc(ipcContext);
registerEnvIpc(ipcContext);
registerBackupIpc(ipcContext);
registerCustomNodesIpc(ipcContext);

// The close prompt's three choices, decided in the renderer. `remember` stores
// the pick so later closes skip the prompt entirely.
ipcMain.handle('window-close-action', (_event, payload) => {
  const action = payload && payload.action;
  if (action !== 'quit' && action !== 'tray' && action !== 'cancel') return false;
  if (payload.remember) writeCloseAction(action === 'cancel' ? null : action);
  if (action === 'quit') quitApp();
  else if (action === 'tray') hideToTray();
  return true;
});

// Tear the tray down on quit so no stale icon lingers in the notification area.
app.on('will-quit', () => {
  if (tray) { tray.destroy(); tray = null; }
});

// Handle app quit
app.on('before-quit', event => {
  if (psBridgeService.isBusy()) { event.preventDefault(); return; }
  comfyIpc.stopForQuit();
});

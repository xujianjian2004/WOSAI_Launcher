const { app, BrowserWindow, ipcMain, dialog, nativeTheme } = require('electron');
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

// The window paints its own background before the renderer has any tokens, so
// the colour the interface last asked for is remembered between launches.
let lastWindowBackground = null;

function windowBackgroundFile() {
  return path.join(getLauncherDir(), '.launcher', 'window.json');
}

function readWindowBackground() {
  try {
    const saved = JSON.parse(fs.readFileSync(windowBackgroundFile(), 'utf8')).background;
    if (/^#[0-9a-f]{6}$/i.test(saved)) return saved;
  } catch (_error) { /* first run, or a read-only install directory */ }
  return nativeTheme.shouldUseDarkColors ? '#0a0e1a' : '#f2f2f2';
}

function rememberWindowBackground(background) {
  if (background === lastWindowBackground) return;
  lastWindowBackground = background;
  // A development checkout keeps no runtime state of its own.
  if (!app.isPackaged) return;
  try {
    const file = windowBackgroundFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ background }) + '\n', 'utf8');
  } catch (_error) { /* cosmetic only: a read-only directory still runs */ }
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

  // Finish the node transaction before allowing the launcher window to close.
  mainWindow.on('close', event => {
    if (psBridgeService.isBusy()) {
      event.preventDefault();
      sendLog('PS Bridge 节点正在安装或更新，请等待完成后再关闭启动器。', 'system');
    }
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


ipcMain.handle('load-settings', async () => {
  return getSettings();
});

ipcMain.handle('save-settings', async (event, settings) => {
  const fs = require('fs');
  try {
    fs.writeFileSync(configPath, JSON.stringify(settings, null, 2), 'utf-8');
    return true;
  } catch (e) {
    console.error('Failed to save settings:', e);
    return false;
  }
});

// Resolved environment information (install root, layout, Python and Git)
ipcMain.handle('get-environment-info', async (event, settings) => {
  const effectiveSettings = mergeWithSavedSettings(settings);
  const comfyDir = getComfyDir(effectiveSettings);
  const info = describeEnvironment(comfyDir, effectiveSettings);
  return {
    comfyDir: info.comfyDir,
    layout: info.layout,
    python: info.python.executable,
    pythonSource: info.python.source,
    git: info.git.executable,
    gitSource: info.git.source,
    venv: info.python.venv
  };
});

// Hardware panel: CPU / RAM / disk / GPU, plus the PyTorch reservation that is
// only visible from a running ComfyUI.
const hardwareStats = require('./hardware-stats.cjs');

function resolveComfyPort(settings) {
  const args = String((settings && settings.customArgs) || '');
  const match = args.match(/--port(?:[=\s]+)(\d{2,5})/);
  return match ? Number(match[1]) : 8188;
}

ipcMain.handle('hardware-stats', async (event, settings) => {
  try {
    const effectiveSettings = mergeWithSavedSettings(settings);
    return await hardwareStats.collect({
      comfyDir: getComfyDir(effectiveSettings),
      port: resolveComfyPort(effectiveSettings),
      comfyRunning: Boolean(comfyProcess)
    });
  } catch (error) {
    console.error('[Hardware] collect failed:', error);
    return { ok: false, message: error.message };
  }
});

// Python environment inspection (environment page, P0 of the env/backup work).
const envService = require('./env-service.cjs');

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

ipcMain.handle('env-packages', async (event, settings) => {
  try {
    const { pythonExe, pythonReady, info } = resolvePythonForSettings(settings);
    if (!pythonReady) {
      return { ok: false, code: 'MISSING_PYTHON', source: info.python.source, packages: [] };
    }
    const started = Date.now();
    const result = await envService.collectPackages({ pythonExe });
    console.log(`[Env] pip freeze: ${result.packages.length} packages in ${Date.now() - started} ms`);
    return { ...result, source: info.python.source };
  } catch (error) {
    console.error('[Env] package scan failed:', error);
    return { ok: false, code: 'FAILED', message: error.message, packages: [] };
  }
});

ipcMain.handle('mirror-test', async (event, urls) => {
  try {
    return { ok: true, latency: await envService.mirrorLatency(urls) };
  } catch (error) {
    return { ok: false, message: error.message, latency: {} };
  }
});

ipcMain.handle('env-versions', async (event, settings, name) => {
  try {
    const { pythonExe, pythonReady, effectiveSettings } = resolvePythonForSettings(settings);
    if (!pythonReady) return { ok: false, code: 'MISSING_PYTHON', versions: [] };
    const mirrorUrl = effectiveSettings.usePypiMirror ? effectiveSettings.pypiMirrorUrl : '';
    return await envService.queryVersions({ pythonExe, name, mirrorUrl });
  } catch (error) {
    return { ok: false, code: 'FAILED', message: error.message, versions: [] };
  }
});

// ── pip operations (P1): one streaming task at a time ───────────────────────
let envTask = null;

function sendEnvTask(event, payload) {
  if (!event || !event.sender || event.sender.isDestroyed()) return;
  event.sender.send('env-task', payload);
}

function killTaskTree(child) {
  if (!child || !child.pid) return;
  if (process.platform === 'win32') {
    // pip spawns build subprocesses; kill the whole tree or they keep writing.
    execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  } else {
    child.kill('SIGKILL');
  }
}

async function runPipTask(event, settings, { label, buildArgs, timeoutMs = 1800000 }) {
  if (envTask || backupTask) return { ok: false, code: 'BUSY' };
  const { pythonExe, pythonReady } = resolvePythonForSettings(settings);
  if (!pythonReady) return { ok: false, code: 'MISSING_PYTHON' };

  const taskId = `env-${Date.now().toString(36)}`;
  const task = { id: taskId, child: null, cancelled: false };
  envTask = task;
  sendEnvTask(event, { taskId, type: 'start', label });

  try {
    const result = await envService.runStreaming(pythonExe, buildArgs(pythonExe), {
      onLine: line => sendEnvTask(event, { taskId, type: 'log', line }),
      onSpawn: child => {
        task.child = child;
        if (task.cancelled) killTaskTree(child);
      },
      timeoutMs
    });
    // The pip exit code is a number the UI cannot translate, so it is reported
    // as one stable code and the detail stays in the streamed task log.
    const code = task.cancelled ? 'CANCELLED' : result.timedOut ? 'TIMEOUT' : (result.code === 0 ? 'OK' : 'PIP_FAILED');
    const ok = code === 'OK';
    sendEnvTask(event, { taskId, type: 'done', ok, code });
    return { ok, code, taskId, output: result.output };
  } finally {
    envTask = null;
  }
}

function envMirror(settings) {
  const effective = mergeWithSavedSettings(settings);
  return effective.usePypiMirror ? (effective.pypiMirrorUrl || '') : '';
}

ipcMain.handle('env-install', (event, settings, payload) => {
  const spec = envService.validateSpec(payload && payload.spec);
  if (!spec) return { ok: false, code: 'INVALID_SPEC' };
  const upgrade = Boolean(payload && payload.upgrade);
  const mirror = envMirror(settings);
  return runPipTask(event, settings, {
    label: `pip install ${upgrade ? '-U ' : ''}${spec}`,
    buildArgs: python => envService.pipArgs('install', upgrade ? ['-U', spec] : [spec], mirror)
  });
});

ipcMain.handle('env-install-whl', (event, settings, payload) => {
  const fs = require('fs');
  const file = String((payload && payload.path) || '');
  if (!file || !fs.existsSync(file) || !file.toLowerCase().endsWith('.whl')) {
    return { ok: false, code: 'INVALID_PATH' };
  }
  const mirror = envMirror(settings);
  return runPipTask(event, settings, {
    label: `pip install ${path.basename(file)}`,
    buildArgs: python => envService.pipArgs('install', [file], mirror)
  });
});

ipcMain.handle('env-install-source', (event, settings, payload) => {
  const fs = require('fs');
  const dir = String((payload && payload.dir) || '');
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    return { ok: false, code: 'INVALID_PATH' };
  }
  const requirements = path.join(dir, 'requirements.txt');
  const hasRequirements = fs.existsSync(requirements);
  const mirror = envMirror(settings);
  return runPipTask(event, settings, {
    label: `pip install ${path.basename(dir)}${hasRequirements ? ' (requirements.txt)' : ''}`,
    buildArgs: python => envService.pipArgs('install', hasRequirements ? ['-r', requirements] : [dir], mirror)
  });
});

ipcMain.handle('env-uninstall', (event, settings, payload) => {
  const name = envService.validateName(payload && payload.name);
  if (!name) return { ok: false, code: 'INVALID_NAME' };
  return runPipTask(event, settings, {
    label: `pip uninstall -y ${name}`,
    buildArgs: python => envService.pipArgs('uninstall', ['-y', name]),
    timeoutMs: 300000
  });
});

ipcMain.handle('env-check', async (event, settings) => {
  if (envTask) return { ok: false, code: 'BUSY' };
  const { pythonExe, pythonReady } = resolvePythonForSettings(settings);
  if (!pythonReady) return { ok: false, code: 'MISSING_PYTHON' };
  const taskId = `env-${Date.now().toString(36)}`;
  sendEnvTask(event, { taskId, type: 'start', label: 'pip check' });
  try {
    const result = await envService.runStreaming(pythonExe, envService.pipArgs('check'), {
      onLine: line => sendEnvTask(event, { taskId, type: 'log', line }),
      timeoutMs: 300000
    });
    const conflicts = envService.parseCheck(result.output);
    sendEnvTask(event, { taskId, type: 'done', ok: result.code === 0, code: result.code === 0 ? 'OK' : 'CONFLICTS', conflicts: conflicts.length });
    return { ok: result.code === 0, taskId, conflicts };
  } finally {
    /* nothing to release: pip check is short and not cancellable by design */
  }
});

ipcMain.handle('env-export', async (event, settings) => {
  const { pythonExe, pythonReady } = resolvePythonForSettings(settings);
  if (!pythonReady) return { ok: false, code: 'MISSING_PYTHON' };

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const target = await dialog.showSaveDialog(mainWindow, {
    title: '导出库列表',
    defaultPath: `requirements-${stamp}.txt`,
    filters: [{ name: 'Text', extensions: ['txt'] }]
  });
  if (target.canceled || !target.filePath) return { ok: false, code: 'CANCELED' };

  const result = await envService.runStreaming(pythonExe, envService.pipArgs('freeze'), { timeoutMs: 300000 });
  if (result.code !== 0) return { ok: false, code: 'FREEZE_FAILED', message: result.output.slice(-400) };
  const fs = require('fs');
  fs.writeFileSync(target.filePath, result.output.replace(/\r\n/g, '\n'), 'utf8');
  sendLog(`[Env] requirements exported: ${target.filePath}`, 'system');
  return { ok: true, path: target.filePath };
});

ipcMain.handle('env-import', async (event, settings) => {
  const picked = await dialog.showOpenDialog(mainWindow, {
    title: '还原库列表',
    properties: ['openFile'],
    filters: [{ name: 'Requirements', extensions: ['txt'] }]
  });
  if (picked.canceled || !picked.filePaths.length) return { ok: false, code: 'CANCELED' };
  const file = picked.filePaths[0];
  const mirror = envMirror(settings);
  return runPipTask(event, settings, {
    label: `pip install -r ${path.basename(file)}`,
    buildArgs: python => envService.pipArgs('install', ['-r', file], mirror)
  });
});

ipcMain.handle('env-task-cancel', () => {
  if (!envTask) return { ok: false, code: 'NO_TASK' };
  envTask.cancelled = true;
  killTaskTree(envTask.child);
  return { ok: true };
});

// ── Backup / restore / migrate (P2) ─────────────────────────────────────────
const backupService = require('./backup-service.cjs');
let backupTask = null;

function sendBackupEvent(event, payload) {
  if (!event || !event.sender || event.sender.isDestroyed()) return;
  event.sender.send('backup-task', payload);
}

function backupContext(settings) {
  const { pythonExe, pythonReady } = resolvePythonForSettings(settings);
  const envRoot = pythonReady ? backupService.resolveEnvRoot(pythonExe) : '';
  return {
    envRoot,
    envName: envRoot ? path.basename(envRoot) : '',
    pythonReady
  };
}

function isInside(child, parent) {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
}

ipcMain.handle('backup-precheck', async (event, settings, payload) => {
  if (backupTask) return { ok: false, code: 'BUSY' };
  const fs = require('fs');
  const { envRoot, envName } = backupContext(settings);
  if (!envRoot || !fs.existsSync(envRoot)) return { ok: false, code: 'MISSING_ENV' };

  sendBackupEvent(event, { type: 'scan-start' });
  const stats = await backupService.dirStats(envRoot, {
    onTick: progress => sendBackupEvent(event, { type: 'scan', files: progress.files, bytes: progress.bytes })
  });
  const target = String((payload && payload.target) || '');
  const free = target ? await backupService.freeSpace(target) : 0;
  sendBackupEvent(event, { type: 'scan-done', files: stats.files, bytes: stats.bytes });
  return { ok: true, envRoot, envName, bytes: stats.bytes, files: stats.files, free };
});

ipcMain.handle('backup-run', async (event, settings, payload) => {
  if (backupTask || envTask) return { ok: false, code: 'BUSY' };
  const fs = require('fs');
  const mode = String((payload && payload.mode) || 'backup');
  const target = String((payload && payload.target) || '').trim();
  const safetyBackup = Boolean(payload && payload.safetyBackup);
  const { envRoot, envName } = backupContext(settings);
  if (!envRoot || !fs.existsSync(envRoot)) return { ok: false, code: 'MISSING_ENV' };
  if (!target) return { ok: false, code: 'MISSING_TARGET' };

  // Source and destination of a copy must not contain each other.
  if (isInside(target, envRoot) || isInside(envRoot, target)) return { ok: false, code: 'PATH_OVERLAP' };

  let source = envRoot;
  let destination = target;
  if (mode === 'restore') {
    source = target;
    destination = envRoot;
    if (!fs.existsSync(source) || !backupService.isEnvRoot(source)) return { ok: false, code: 'NOT_AN_ENV' };
  } else if (!(await backupService.isEmptyDir(destination))) {
    return { ok: false, code: 'TARGET_NOT_EMPTY' };
  }

  const taskId = `backup-${Date.now().toString(36)}`;
  const task = { id: taskId, child: null, cancelled: false };
  backupTask = task;
  const started = Date.now();
  let safetyPath = '';

  try {
    if (mode === 'restore' && safetyBackup) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      safetyPath = `${envRoot}.bak-${stamp}`;
      sendBackupEvent(event, { type: 'stage', stage: 'safety', label: `备份当前环境 → ${path.basename(safetyPath)}` });
      const guard = await backupService.runRobocopy({
        source: envRoot,
        target: safetyPath,
        onSpawn: child => { task.child = child; if (task.cancelled) backupService.killTree(child); },
        onLine: line => sendBackupEvent(event, { type: 'log', line })
      });
      if (guard.code >= 8 || task.cancelled) {
        const code = task.cancelled ? 'CANCELLED' : 'SAFETY_BACKUP_FAILED';
        sendBackupEvent(event, { type: 'done', ok: false, code, copied: guard.copied });
        return { ok: false, code, safetyPath };
      }
    }

    const totalFiles = mode === 'restore' ? 0 : (await backupService.dirStats(source)).files;
    sendBackupEvent(event, { type: 'stage', stage: 'copy', label: mode === 'restore' ? '还原环境' : (mode === 'migrate' ? '迁移环境' : '备份环境'), totalFiles });

    const result = await backupService.runRobocopy({
      source,
      target: destination,
      totalFiles,
      onSpawn: child => { task.child = child; if (task.cancelled) backupService.killTree(child); },
      onFile: (copied, bytes) => sendBackupEvent(event, { type: 'progress', copied, bytes, totalFiles }),
      onLine: line => sendBackupEvent(event, { type: 'log', line })
    });

    const cancelled = task.cancelled;
    const ok = !cancelled && result.code >= 0 && result.code <= 7;
    // robocopy's exit code is a number the UI cannot translate, so it is
    // reported as one stable code and the detail stays in the task log.
    const code = cancelled ? 'CANCELLED' : (ok ? 'OK' : 'ROBOCOPY_FAILED');
    sendLog(`[Backup] ${mode} → ${destination}: ${ok ? 'ok' : `robocopy exit ${result.code}`} (${result.copied} files)`, ok ? 'system' : 'error');
    const seconds = Math.round((Date.now() - started) / 1000);
    if (ok) {
      appendHistory({
        at: new Date().toISOString(),
        mode,
        target: destination,
        bytes: result.bytes,
        files: result.copied,
        seconds,
        safetyPath
      });
    }
    sendBackupEvent(event, { type: 'done', ok, code, copied: result.copied, bytes: result.bytes, seconds });
    return { ok, code, copied: result.copied, bytes: result.bytes, target: destination, safetyPath, seconds };
  } finally {
    backupTask = null;
  }
});

ipcMain.handle('backup-cancel', () => {
  if (!backupTask) return { ok: false, code: 'NO_TASK' };
  backupTask.cancelled = true;
  backupService.killTree(backupTask.child);
  return { ok: true };
});

// ── Backup history (P3) ─────────────────────────────────────────────────────
function historyFile() {
  return path.join(getLauncherDir(), 'launcher-data', 'backup-history.json');
}

function readHistory() {
  const fs = require('fs');
  try {
    const list = JSON.parse(fs.readFileSync(historyFile(), 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch (_error) {
    return [];
  }
}

function appendHistory(entry) {
  const fs = require('fs');
  try {
    fs.mkdirSync(path.dirname(historyFile()), { recursive: true });
    const list = [entry, ...readHistory()].slice(0, 50);
    fs.writeFileSync(historyFile(), JSON.stringify(list, null, 2), 'utf8');
  } catch (error) {
    console.error('[Backup] could not record history:', error);
  }
}

ipcMain.handle('backup-history', () => ({ ok: true, items: readHistory() }));

ipcMain.handle('backup-history-clear', () => {
  const fs = require('fs');
  try {
    fs.writeFileSync(historyFile(), '[]', 'utf8');
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error.message };
  }
});

ipcMain.handle('backup-reveal', async (event, target) => {
  const fs = require('fs');
  const candidate = String(target || '');
  if (!candidate || !fs.existsSync(candidate)) return { ok: false, code: 'NOT_FOUND' };
  const message = await require('electron').shell.openPath(candidate);
  return { ok: !message, message };
});

// ── Requirements health (P3) ────────────────────────────────────────────────
ipcMain.handle('env-deps-report', async (event, settings) => {
  try {
    const { pythonExe, pythonReady, comfyDir } = resolvePythonForSettings(settings);
    if (!pythonReady) return { ok: false, code: 'MISSING_PYTHON', nodes: [] };
    const packages = await envService.collectPackages({ pythonExe });
    if (!packages.ok) return { ok: false, code: packages.code || 'FREEZE_FAILED', nodes: [] };
    const report = await customNodes.checkRequirements({
      comfyRoot: comfyDir,
      installedNames: packages.packages.map(pkg => pkg.name)
    });
    return { ...report, installed: packages.packages.length };
  } catch (error) {
    console.error('[Env] dependency report failed:', error);
    return { ok: false, code: 'FAILED', message: error.message, nodes: [] };
  }
});

ipcMain.handle('env-install-specs', (event, settings, payload) => {
  const specs = (Array.isArray(payload && payload.specs) ? payload.specs : [])
    .map(spec => envService.validateSpec(spec))
    .filter(Boolean);
  if (!specs.length) return { ok: false, code: 'INVALID_SPEC' };
  const mirror = envMirror(settings);
  return runPipTask(event, settings, {
    label: `pip install ${specs.length} package(s)`,
    buildArgs: () => envService.pipArgs('install', specs, mirror)
  });
});

// Install the requirements of the freshly checked-out ComfyUI version.
function installRequirements(comfyDir) {
  const fs = require('fs');
  const requirements = path.join(comfyDir, 'requirements.txt');
  if (!fs.existsSync(requirements)) {
    return { success: false, message: 'requirements.txt 不存在，跳过依赖更新' };
  }
  const detected = environment.describe(comfyDir, {}, fs, process.env);
  const python = detected.python.executable;
  if (!python || !fs.existsSync(python)) {
    return { success: false, message: '未找到 Python 解释器，跳过依赖更新' };
  }
  sendLog('正在同步新版本的依赖 (pip install -r requirements.txt)...', 'system');
  const child = spawn(python, ['-m', 'pip', 'install', '-r', requirements], {
    cwd: comfyDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
  });
  child.stdout.on('data', data => {
    const text = data.toString().trim();
    if (text) sendLog(text, 'info');
  });
  child.stderr.on('data', data => {
    const text = data.toString().trim();
    if (text) sendLog(text, 'error');
  });
  return new Promise(resolve => {
    child.on('close', code => {
      if (code === 0) {
        sendLog('依赖同步完成', 'system');
        resolve({ success: true, message: '依赖同步完成' });
      } else {
        sendLog(`依赖同步失败，退出码: ${code}`, 'error');
        resolve({ success: false, message: `依赖同步失败，退出码: ${code}` });
      }
    });
    child.on('error', err => {
      sendLog(`依赖同步出错: ${err.message}`, 'error');
      resolve({ success: false, message: err.message });
    });
  });
}

// Run update script after version switch
ipcMain.handle('run-update-script', async () => {
  const fs = require('fs');
  const comfyDir = getComfyDir();
  const updateBatPath = path.join(comfyDir, 'update', 'update_comfyui.bat');

  console.log('[Update Script] Checking for:', updateBatPath);

  if (!fs.existsSync(updateBatPath)) {
    // Only the portable package ships update/update_comfyui.bat. Desktop and
    // 秋枼 / 绘世 installs manage ComfyUI as a git checkout, so the equivalent
    // action after a version switch is installing that version's requirements.
    return installRequirements(comfyDir);
  }

  return new Promise((resolve) => {
    console.log('[Update Script] Executing:', updateBatPath);

    // Execute the bat file and wait for completion
    const updateProcess = spawn('cmd.exe', ['/c', updateBatPath], {
      cwd: path.join(comfyDir, 'update'),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });

    let output = '';
    let errorOutput = '';

    updateProcess.stdout.on('data', (data) => {
      const text = data.toString();
      output += text;
      console.log('[Update Script] stdout:', text.trim());
      sendLog(text.trim(), 'info');
    });

    updateProcess.stderr.on('data', (data) => {
      const text = data.toString();
      errorOutput += text;
      console.log('[Update Script] stderr:', text.trim());
      sendLog(text.trim(), 'error');
    });

    updateProcess.on('close', (code) => {
      console.log('[Update Script] Process exited with code:', code);
      if (code === 0) {
        sendLog('更新脚本执行完成', 'system');
        resolve({ success: true, message: '更新脚本执行成功', output });
      } else {
        sendLog(`更新脚本执行失败，退出码: ${code}`, 'error');
        resolve({ success: false, message: `更新脚本执行失败，退出码: ${code}`, error: errorOutput });
      }
    });

    updateProcess.on('error', (err) => {
      console.error('[Update Script] Error:', err);
      sendLog(`更新脚本执行出错: ${err.message}`, 'error');
      resolve({ success: false, message: err.message });
    });
  });
});

// App lifecycle
app.whenReady().then(() => {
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

// PS Bridge node installation (public main source snapshots only).
const { createPSBridgeService } = require('./ps-bridge-service.cjs');
const psBridgeService = createPSBridgeService({
  getRoot: getComfyDir,
  getSettings,
  isComfyRunning: () => Boolean(comfyProcess),
  log: message => sendLog(message, 'system'),
  onProgress: progress => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('ps-bridge-progress', progress);
  },
});
// ---------------------------------------------------------------- IPC surface
require('./ipc/window.cjs')({
    getMainWindow: () => mainWindow,
    rememberWindowBackground,
});

const comfyIpc = require('./ipc/comfy.cjs');
comfyIpc({
    sendLog,
    sendStatus,
    mergeWithSavedSettings,
    getComfyDir,
    describeEnvironment,
    getSettings,
    psBridgeService,
    getMainWindow: () => mainWindow,
});

ipcMain.handle('get-ps-bridge-status', () => psBridgeService.getStatus());
ipcMain.handle('update-ps-bridge', () => psBridgeService.update());
ipcMain.handle('open-ps-bridge-directory', async () => {
  try {
    const message = await require('electron').shell.openPath(await psBridgeService.directoryToOpen());
    return { success: !message, message };
  } catch (error) {
    return { success: false, message: error.message };
  }
});

// ============================================
// Custom node (extension) management
// ============================================
const customNodes = require('./custom-nodes-service.cjs');

function customNodeContext(settings) {
  const fs = require('fs');
  const effective = { ...getSettings(), ...(settings || {}) };
  const comfyRoot = getComfyDir(effective);
  return {
    comfyRoot,
    settings: effective,
    gitExe: environment.resolveGit(comfyRoot, effective, fs, process.env).executable,
    pythonExe: environment.resolvePython(comfyRoot, effective, fs).executable
  };
}

// Only one clone / pull may run at a time: concurrent git operations on the
// same custom_nodes folder fight over the index and produce confusing errors.
let extensionBusy = false;
// Mirrors the running install for renderer pages that mount mid-install.
let extensionInstallProgress = null;

async function runExtensionTask(task) {
  if (extensionBusy) {
    return { ok: false, code: 'BUSY', message: 'Another extension task is still running' };
  }
  extensionBusy = true;
  try {
    return await task();
  } catch (error) {
    console.error('[Extensions]', error);
    sendLog(`[Extensions] ${error.message}`, 'error');
    return { ok: false, code: error.code || 'FAILED', message: error.message };
  } finally {
    extensionBusy = false;
  }
}

ipcMain.handle('custom-nodes-list', async (event, settings) => {
  try {
    const ctx = customNodeContext(settings);
    return await customNodes.list({ comfyRoot: ctx.comfyRoot, gitExe: ctx.gitExe });
  } catch (error) {
    console.error('[Extensions] list failed:', error);
    return { ok: false, code: error.code || 'FAILED', message: error.message, items: [] };
  }
});

ipcMain.handle('custom-node-set-enabled', async (event, settings, dirName, enabled) => {
  try {
    const ctx = customNodeContext(settings);
    const result = customNodes.setEnabled({ comfyRoot: ctx.comfyRoot, dirName, enabled });
    sendLog(`[Extensions] ${enabled ? 'Enabled' : 'Disabled'}: ${dirName}`, 'system');
    return result;
  } catch (error) {
    sendLog(`[Extensions] ${error.message}`, 'error');
    return { ok: false, code: error.code || 'FAILED', message: error.message };
  }
});

ipcMain.handle('custom-node-uninstall', async (event, settings, dirName) => {
  try {
    const ctx = customNodeContext(settings);
    const result = customNodes.uninstall({ comfyRoot: ctx.comfyRoot, dirName });
    sendLog(`[Extensions] Moved to trash: ${dirName} -> ${result.trashPath}`, 'system');
    return result;
  } catch (error) {
    sendLog(`[Extensions] ${error.message}`, 'error');
    return { ok: false, code: error.code || 'FAILED', message: error.message };
  }
});

ipcMain.handle('custom-node-install-status', () => ({
  ok: true,
  busy: extensionBusy,
  progress: extensionInstallProgress
}));

ipcMain.handle('custom-node-install', (event, settings, url) => runExtensionTask(async () => {
  const ctx = customNodeContext(settings);
  sendLog(`[Extensions] Installing ${url}`, 'system');
  let result;
  try {
    result = await customNodes.install({
      comfyRoot: ctx.comfyRoot,
      gitExe: ctx.gitExe,
      pythonExe: ctx.pythonExe,
      settings: ctx.settings,
      url,
      onLog: line => sendLog(`[Extensions] ${line}`, 'info'),
      onProgress: progress => {
        extensionInstallProgress = { url, ...progress };
        if (!event.sender.isDestroyed()) event.sender.send('extension-install-progress', { url, ...progress });
      }
    });
  } finally {
    extensionInstallProgress = null;
  }
  sendLog(`[Extensions] Installed ${result.name}${result.dependenciesInstalled ? ' (dependencies installed)' : ''}`, 'system');
  return result;
}));

ipcMain.handle('custom-node-update', (event, settings, dirName) => runExtensionTask(async () => {
  const ctx = customNodeContext(settings);
  sendLog(`[Extensions] Updating ${dirName}`, 'system');
  const result = await customNodes.update({
    comfyRoot: ctx.comfyRoot,
    gitExe: ctx.gitExe,
    pythonExe: ctx.pythonExe,
    settings: ctx.settings,
    dirName,
    onLog: line => sendLog(`[Extensions] ${line}`, 'info')
  });
  sendLog(`[Extensions] ${dirName} ${result.changed ? `updated to ${result.hash}` : 'is already up to date'}`, 'system');
  return result;
}));

ipcMain.handle('custom-node-updates', async (event, settings, items) => {
  try {
    const ctx = customNodeContext(settings);
    return await customNodes.checkUpdates({
      comfyRoot: ctx.comfyRoot,
      gitExe: ctx.gitExe,
      items: Array.isArray(items) ? items : [],
      settings: ctx.settings
    });
  } catch (error) {
    return { ok: false, code: error.code || 'FAILED', message: error.message, updates: {} };
  }
});

// Update every node that reported an available update, one repository at a
// time: parallel pulls fight over the same folders and make failures noisy.
ipcMain.handle('custom-node-update-all', (event, settings, dirNames) => runExtensionTask(async () => {
  const ctx = customNodeContext(settings);
  const targets = (Array.isArray(dirNames) ? dirNames : []).filter(name => typeof name === 'string' && name);
  const updated = [];
  const failed = [];

  for (const dirName of targets) {
    sendLog(`[Extensions] Updating ${dirName} (${updated.length + failed.length + 1}/${targets.length})`, 'system');
    try {
      const result = await customNodes.update({
        comfyRoot: ctx.comfyRoot,
        gitExe: ctx.gitExe,
        pythonExe: ctx.pythonExe,
        settings: ctx.settings,
        dirName,
        onLog: line => sendLog(`[Extensions] ${line}`, 'info')
      });
      if (result.changed) updated.push(dirName);
    } catch (error) {
      console.error('[Extensions] update failed:', dirName, error);
      sendLog(`[Extensions] ${dirName}: ${error.message}`, 'error');
      failed.push({ dirName, code: error.code || 'FAILED', message: error.message });
    }
  }

  customNodes.forgetUpdates();
  sendLog(`[Extensions] Bulk update finished: ${updated.length} updated, ${failed.length} failed`, 'system');
  return { ok: true, updated, failed };
}));

ipcMain.handle('custom-node-refs', async (event, settings, dirName) => {
  try {
    const ctx = customNodeContext(settings);
    return await customNodes.refs({ comfyRoot: ctx.comfyRoot, gitExe: ctx.gitExe, dirName });
  } catch (error) {
    return { ok: false, code: error.code || 'FAILED', message: error.message, tags: [] };
  }
});

ipcMain.handle('custom-node-checkout', (event, settings, dirName, targetRef) => runExtensionTask(async () => {
  const ctx = customNodeContext(settings);
  sendLog(`[Extensions] Checking out ${targetRef} in ${dirName}`, 'system');
  const result = await customNodes.checkout({
    comfyRoot: ctx.comfyRoot,
    gitExe: ctx.gitExe,
    pythonExe: ctx.pythonExe,
    settings: ctx.settings,
    dirName,
    ref: targetRef,
    onLog: line => sendLog(`[Extensions] ${line}`, 'info')
  });
  return result;
}));

ipcMain.handle('custom-nodes-registry', async (event, query, page) => {
  try {
    return await customNodes.searchRegistry({ query, page });
  } catch (error) {
    return { ok: false, code: error.code || 'FAILED', message: error.message, items: [] };
  }
});

// Handle app quit
app.on('before-quit', event => {
  if (psBridgeService.isBusy()) { event.preventDefault(); return; }
  comfyIpc.stopForQuit();
});

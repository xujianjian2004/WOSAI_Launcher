const { app, BrowserWindow, ipcMain, dialog, nativeTheme } = require('electron');
const path = require('path');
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

// Window control handlers
ipcMain.handle('minimize-window', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.handle('maximize-window', () => {
  if (mainWindow) {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  }
});

ipcMain.handle('close-window', () => {
  if (mainWindow) mainWindow.close();
});

// Select directory dialog
ipcMain.handle('select-directory', async () => {
  const { dialog } = require('electron');
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory']
  });
  if (!result.canceled && result.filePaths.length > 0) {
    return result.filePaths[0];
  }
  return null;
});

// Select file dialog
ipcMain.handle('select-file', async (event, filters) => {
  const { dialog } = require('electron');
  const options = {
    properties: ['openFile']
  };
  if (filters && filters.length > 0) {
    options.filters = filters;
  }
  const result = await dialog.showOpenDialog(mainWindow, options);
  if (!result.canceled && result.filePaths.length > 0) {
    return result.filePaths[0];
  }
  return null;
});

// Export the console log to a user-chosen file
ipcMain.handle('export-logs', async (event, payload) => {
  const fs = require('fs');
  const path = require('path');
  const { dialog } = require('electron');
  const content = typeof payload?.content === 'string' ? payload.content : '';
  if (!content.trim()) {
    return { success: false, canceled: false, error: '没有可导出的日志内容' };
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const suggested = payload?.fileName && /^[\w.\- ]+$/.test(payload.fileName)
    ? payload.fileName
    : `vlauncher-log-${stamp}.txt`;
  const result = await dialog.showSaveDialog(mainWindow, {
    title: '导出日志',
    defaultPath: path.join(app.getPath('documents'), suggested),
    filters: [
      { name: '文本日志', extensions: ['txt'] },
      { name: '所有文件', extensions: ['*'] }
    ]
  });
  if (result.canceled || !result.filePath) {
    return { success: false, canceled: true };
  }
  try {
    fs.writeFileSync(result.filePath, content, 'utf8');
    return { success: true, canceled: false, filePath: result.filePath };
  } catch (error) {
    return { success: false, canceled: false, error: error.message };
  }
});

// IPC Handlers

// Start ComfyUI
ipcMain.handle('start-comfy', async (event, settings, mode) => {
  if (await psBridgeService.isInstalling()) {
    throw new Error('PS Bridge 节点正在安装或更新，请等待完成后再启动 ComfyUI。');
  }
  if (comfyProcess) {
    sendLog('ComfyUI 已在运行中', 'error');
    return;
  }

  try {
    const effectiveSettings = mergeWithSavedSettings(settings);
    const comfyDir = getComfyDir(effectiveSettings);
    const envInfo = describeEnvironment(comfyDir, effectiveSettings);
    const pythonPath = envInfo.python.executable;
    const gitExePath = envInfo.git.executable;

    // Portable packages ship python_embeded, Desktop installs use the uv venv
    // (or standalone-env). When none of them is present the spawn would fail
    // with a bare ENOENT, so explain what is missing instead.
    if (!pythonPath || !require('fs').existsSync(pythonPath)) {
      throw new Error(
        `未找到可用的 Python 解释器：${pythonPath || '(未配置)'}\n` +
        '便携版应包含 python_embeded\\python.exe；桌面版应包含 ComfyUI\\.venv\\Scripts\\python.exe 或 standalone-env。\n' +
        '也可以在「设置」中手动指定 Python 路径。'
      );
    }

    const layoutName = envInfo.layout === environment.LAYOUT.DESKTOP
      ? 'ComfyUI 桌面版 (standalone-env)'
      : envInfo.layout === environment.LAYOUT.PORTABLE
        ? 'ComfyUI 便携版'
        : envInfo.layout === environment.LAYOUT.HUISHI
          ? '秋枼 / 绘世启动器'
          : '自定义/未知';
    sendLog(`环境类型: ${layoutName}`, 'info');
    if (envInfo.python.source === 'desktop-venv') {
      sendLog('使用桌面版虚拟环境 Python (.venv)', 'info');
    } else if (envInfo.python.source === 'desktop-standalone') {
      sendLog('使用桌面版 standalone-env Python', 'info');
    } else if (envInfo.python.source === 'huishi') {
      sendLog('使用秋枼 / 绘世内置 Python', 'info');
    } else if (envInfo.python.source === 'custom') {
      sendLog(`使用自定义 Python: ${pythonPath}`, 'info');
    } else {
      sendLog(`使用 Python: ${pythonPath}`, 'info');
    }
    if (envInfo.git.source === 'system') {
      sendLog(`使用系统 Git: ${gitExePath}`, 'info');
    } else if (envInfo.git.source === 'custom') {
      sendLog(`使用自定义 Git: ${gitExePath}`, 'info');
    }

    const mainPyPath = path.join(comfyDir, 'ComfyUI', 'main.py');
    if (!require('fs').existsSync(mainPyPath)) {
      throw new Error(`找不到 ComfyUI/main.py，请检查 ComfyUI 安装目录设置: ${comfyDir}`);
    }

    sendLog(`正在启动 ComfyUI (${mode.toUpperCase()} 模式)...`, 'system');
    sendLog(`工作目录: ${comfyDir}`, 'info');

    // Build command arguments
    // Base args: -s main.py --windows-standalone-build
    let args = ['-s', mainPyPath, '--windows-standalone-build'];

    // Add CPU mode flag if needed
    if (mode.toLowerCase() === 'cpu') {
      args.push('--cpu');
      sendLog('模式: CPU (添加 --cpu 参数)', 'info');
    }

    if (effectiveSettings.customArgs && effectiveSettings.customArgs.trim()) {
      const customArgsText = effectiveSettings.customArgs.trim();
      args = args.concat(customArgsText.split(/\s+/));
      sendLog(`自定义参数: ${customArgsText}`, 'info');
    }

    sendLog(`完整命令: ${pythonPath} ${args.join(' ')}`, 'info');

    // Prepare environment variables
    const typeEnv = {
      ...process.env,
      PYTHONIOENCODING: 'utf-8',
      PYTHONUTF8: '1',
      // CRITICAL: Tell gitpython where to find git
      GIT_PYTHON_GIT_EXECUTABLE: gitExePath || ''
    };

    // Prepend the interpreter and git directories so subprocesses can find them.
    // For Desktop installs this is the .venv/Scripts directory (or standalone-env).
    const prepended = [];
    const pythonDir = path.dirname(pythonPath);
    if (pythonDir) prepended.push(pythonDir);
    if (gitExePath) prepended.push(path.dirname(gitExePath));
    if (prepended.length) {
      typeEnv.PATH = `${prepended.join(';')};${typeEnv.PATH || ''}`;
    }

    // Desktop venvs must not inherit a PYTHONHOME from a portable package.
    delete typeEnv.PYTHONHOME;

    // Inject Network Mirrors
    const pypiUrl = effectiveSettings.pypiMirrorUrl || 'https://pypi.tuna.tsinghua.edu.cn/simple';
    if (effectiveSettings.usePypiMirror) {
      typeEnv['PIP_INDEX_URL'] = pypiUrl;
      sendLog(`[Env] 注入 PIP_INDEX_URL: ${pypiUrl}`, 'info');
    }
    const hfUrl = effectiveSettings.hfMirrorUrl || 'https://hf-mirror.com';
    if (effectiveSettings.useHfMirror) {
      typeEnv['HF_ENDPOINT'] = hfUrl;
      sendLog(`[Env] 注入 HF_ENDPOINT: ${hfUrl}`, 'info');
    }

    // Spawn Python directly with UTF-8 encoding environment
    comfyProcess = spawn(pythonPath, args, {
      cwd: comfyDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: typeEnv
    });

    // Session-based deduplication: track all messages sent during this ComfyUI session
    // This prevents duplicates regardless of timing (ComfyUI outputs VRAM info twice during startup)
    const sentMessages = new Set();

    const sendDedupedLog = (message, type) => {
      // Skip if this exact message was already sent in this session
      if (sentMessages.has(message)) {
        return;
      }

      sentMessages.add(message);
      sendLog(message, type);

    };

    // Decode lines as strict UTF-8 first and GBK as fallback, so messages
    // from external Windows commands (sox, ffmpeg, ...) are not garbled.
    const stdoutDecoder = createLineDecoder();
    const stderrDecoder = createLineDecoder();

    const emitLines = (lines, type) => {
      lines.forEach(line => {
        const message = line.trim();
        if (!message) return;
        // The ComfyUI banner is the reliable "server is up" signal.
        if (message.includes('To see the GUI go to') || message.includes('http://127.0.0.1')) {
          sendStatus('running');
        }
        sendDedupedLog(message, type);
      });
    };

    // Handle stdout
    comfyProcess.stdout.on('data', data => emitLines(stdoutDecoder.push(data), 'info'));

    // Handle stderr (kept as 'info' to preserve session deduplication)
    comfyProcess.stderr.on('data', data => emitLines(stderrDecoder.push(data), 'info'));

    // Handle process exit
    comfyProcess.on('close', (code) => {
      emitLines(stdoutDecoder.flush(), 'info');
      emitLines(stderrDecoder.flush(), 'info');
      sendLog(`ComfyUI 进程已退出，退出码: ${code}`, 'system');
      comfyProcess = null;
      sendStatus(code === 0 ? 'stopped' : 'crashed', { code });
    });

    // Handle process error
    comfyProcess.on('error', (err) => {
      sendLog(`启动失败: ${err.message}`, 'error');
      comfyProcess = null;
      sendStatus('stopped', { code: null });
    });

    sendStatus('starting');

  } catch (error) {
    sendLog(`启动出错: ${error.message}`, 'error');
    throw error;
  }
});

// Stop ComfyUI
ipcMain.handle('stop-comfy', async () => {
  if (!comfyProcess) {
    sendLog('ComfyUI 未在运行', 'error');
    return;
  }

  try {
    sendLog('正在停止 ComfyUI...', 'system');
    sendStatus('stopping');

    const pid = comfyProcess.pid;

    // Kill the ComfyUI process (but NOT browser)
    if (process.platform === 'win32') {
      // Kill ONLY the specific python process, NOT the entire tree (to avoid killing browser)
      try {
        sendLog(`终止 ComfyUI 进程 (PID: ${pid})...`, 'info');
        await new Promise((resolve, reject) => {
          exec(`taskkill /pid ${pid} /f`, (error, stdout, stderr) => {
            if (error) {
              console.error('Taskkill error:', error);
              // Don't reject, continue to Python cleanup
            }
            if (stdout) console.log('Taskkill output:', stdout);
            resolve();
          });
        });
      } catch (e) {
        console.error('Failed to kill process:', e);
      }

      // Then, kill any remaining Python processes related to ComfyUI
      try {
        sendLog('清理残留 Python 进程...', 'info');
        await new Promise((resolve) => {
          // Kill python processes in ComfyUI directory
          exec('taskkill /f /im python.exe /fi "WINDOWTITLE eq *ComfyUI*"', (error) => {
            // Ignore errors, process might not exist
            resolve();
          });
        });

        // Also try to kill python_embeded processes
        await new Promise((resolve) => {
          const comfyDir = getComfyDir();
          exec(`wmic process where "name='python.exe' and commandline like '%${comfyDir.replace(/\\/g, '\\\\')}%'" delete`, (error) => {
            // Ignore errors
            resolve();
          });
        });
      } catch (e) {
        console.error('Failed to cleanup Python processes:', e);
      }
    } else {
      // Unix-like systems
      try {
        comfyProcess.kill('SIGTERM');
        // Wait a bit, then force kill if still running
        setTimeout(() => {
          try {
            process.kill(pid, 0); // Check if process still exists
            comfyProcess.kill('SIGKILL');
          } catch (e) {
            // Process already dead
          }
        }, 2000);
      } catch (e) {
        console.error('Failed to kill process:', e);
      }
    }

    comfyProcess = null;
    sendLog('ComfyUI 已停止', 'system');
    sendLog('所有相关进程已清理', 'info');
  } catch (error) {
    sendLog(`停止失败: ${error.message}`, 'error');
    comfyProcess = null; // Reset anyway
    throw error;
  }
});

// Open terminal
ipcMain.handle('open-terminal', async (event, settings) => {
  console.log('[Terminal] Opening with Settings:', JSON.stringify(settings));
  try {
    const effectiveSettings = mergeWithSavedSettings(settings);
    const comfyDir = getComfyDir(effectiveSettings);
    const envInfo = describeEnvironment(comfyDir, effectiveSettings);
    const tempDir = app.getPath('temp');
    const batchPath = path.join(tempDir, 'launch_terminal.bat');

    let scriptContent = '@echo off\n';
    // Use UTF-8 in the terminal so output from pip/git/Python is readable.
    scriptContent += `chcp 65001 >nul\n`;
    scriptContent += `title ComfyUI Terminal\n`;

    // CRITICAL: Disable Conda completely, clear any inherited PYTHONHOME
    scriptContent += `set "CONDA_SHLVL="\n`;
    scriptContent += `set "CONDA_PROMPT_MODIFIER="\n`;
    scriptContent += `set "CONDA_EXE="\n`;
    scriptContent += `set "CONDA_PREFIX="\n`;
    scriptContent += `set "CONDA_PYTHON_EXE="\n`;
    scriptContent += `set "CONDA_DEFAULT_ENV="\n`;
    scriptContent += `set "PYTHONHOME="\n`;

    const python = envInfo.python;
    if (envInfo.layout === environment.LAYOUT.DESKTOP) {
      // ComfyUI Desktop: activate the uv-created venv, with standalone-env
      // available on PATH for uv/other tools. No PYTHONHOME here.
      const venvScripts = python.venv ? path.join(python.venv, 'Scripts') : '';
      const standaloneDir = path.join(comfyDir, 'standalone-env');
      // Keep the inherited PATH so tools on it (sox, ffmpeg, git, ...) still work.
      scriptContent += `set "PATH=${venvScripts ? venvScripts + ';' : ''}${standaloneDir};%PATH%"\n`;
      if (python.venv) {
        scriptContent += `set "VIRTUAL_ENV=${python.venv}"\n`;
        scriptContent += `call "${path.join(python.venv, 'Scripts', 'activate.bat')}"\n`;
      }
      scriptContent += `echo ========================================\n`;
      scriptContent += `echo ComfyUI Desktop Environment Activated\n`;
      scriptContent += `echo ========================================\n`;
      scriptContent += `echo Python: ${python.executable}\n`;
    } else {
      // Portable package or custom interpreter
      const pythonDir = path.dirname(python.executable);
      if (python.pythonHome) {
        scriptContent += `set "PYTHONHOME=${python.pythonHome}"\n`;
      }
      scriptContent += `set "PATH=${pythonDir};${pythonDir}\\Scripts;${pythonDir}\\Library\\bin;%PATH%"\n`;

      scriptContent += `echo ========================================\n`;
      scriptContent += `echo ComfyUI ${python.source === 'custom' ? 'Custom' : 'Portable'} Environment Activated\n`;
      scriptContent += `echo ========================================\n`;
      scriptContent += `echo Python: ${python.executable}\n`;
    }

    // Set up Git (bundled git, system git on PATH, or an explicit override)
    if (envInfo.git.executable) {
      const gitDir = path.dirname(envInfo.git.executable);
      scriptContent += `set "PATH=%PATH%;${gitDir}"\n`;
      scriptContent += `echo Git: ${envInfo.git.executable}\n`;
    } else {
      scriptContent += `echo Warning: git.exe was not found. Version management will not work.\n`;
    }

    // Inject Network Mirrors
    const pypiUrl = effectiveSettings.pypiMirrorUrl || 'https://pypi.tuna.tsinghua.edu.cn/simple';
    if (effectiveSettings.usePypiMirror) {
      scriptContent += `set "PIP_INDEX_URL=${pypiUrl}"\n`;
      scriptContent += `echo [Env] PIP Mirror Activated: ${pypiUrl}\n`;
    }
    const hfUrl = effectiveSettings.hfMirrorUrl || 'https://hf-mirror.com';
    if (effectiveSettings.useHfMirror) {
      scriptContent += `set "HF_ENDPOINT=${hfUrl}"\n`;
      scriptContent += `echo [Env] HuggingFace Mirror Activated: ${hfUrl}\n`;
    }

    scriptContent += `echo ========================================\n`;
    scriptContent += `echo.\n`;

    // Change to ComfyUI directory
    scriptContent += `cd /d "${comfyDir}"\n`;
    scriptContent += `echo Working Directory: %CD%\n`;
    scriptContent += `echo.\n`;

    // Verify environment
    scriptContent += `python --version\n`;
    scriptContent += `python -m pip --version\n`;
    scriptContent += `git --version\n`;
    scriptContent += `echo.\n`;

    // Create doskey alias for pip
    scriptContent += `echo Creating command aliases...\n`;
    scriptContent += `doskey pip=python -m pip $*\n`;
    scriptContent += `echo.\n`;
    scriptContent += `echo ========================================\n`;
    scriptContent += `echo IMPORTANT: Use these commands:\n`;
    scriptContent += `echo   - python       (works directly)\n`;
    scriptContent += `echo   - pip          (aliased to: python -m pip)\n`;
    scriptContent += `echo   - git          (works directly)\n`;
    scriptContent += `echo ========================================\n`;
    scriptContent += `echo.\n`;

    // Stay in cmd.exe (not PowerShell to avoid profile loading)
    scriptContent += `cmd /k\n`;

    const fs = require('fs');
    fs.writeFileSync(batchPath, scriptContent);

    // Spawn the batch file in a new window using 'start'
    spawn('cmd.exe', ['/c', 'start', 'cmd.exe', '/c', batchPath], {
      detached: true,
      stdio: 'ignore'
    }).unref();

    sendLog('已打开终端窗口', 'system');
  } catch (error) {
    sendLog(`打开终端失败: ${error.message}`, 'error');
    throw error;
  }
});

// Git commands
ipcMain.handle('git-command', async (event, command, settings) => {
  return new Promise(async (resolve, reject) => {
    const fs = require('fs');
    const rootDir = getComfyDir(settings);
    const comfyDir = path.join(rootDir, 'ComfyUI');
    const gitInfo = environment.resolveGit(rootDir, settings || {}, fs, process.env);
    const gitExe = gitInfo.executable;

    const env = { ...process.env };

    // Check if git.exe exists. Desktop installs fall back to a git.exe on PATH.
    if (!gitExe || !fs.existsSync(gitExe)) {
      const errMsg = gitExe
        ? `Git 可执行文件不存在: ${gitExe}`
        : '找不到 Git。请安装 Git for Windows，或在设置中指定 git.exe 路径。';
      console.error(`[Git Command] ${errMsg}`);
      reject(new Error(errMsg));
      return;
    }

    // Check if working directory (ComfyUI) exists
    if (!fs.existsSync(comfyDir)) {
      const errMsg = `ComfyUI 目录不存在: ${comfyDir}`;
      console.error(`[Git Command] ${errMsg}`);
      reject(new Error(errMsg));
      return;
    }

    // If proxy is enabled and command is fetch or pull, use ghproxy URL rewrite approach
    const useGitMirror = settings.useGithubMirror || settings.useGitHubProxy;
    const gitMirrorUrl = (settings.githubMirrorUrl || 'https://ghproxy.net/').replace(/\/$/, '');
    const needsProxy = useGitMirror && (command.includes('fetch') || command.includes('pull') || command.includes('clone'));

    const runGitCommand = (args) => {
      return new Promise((res, rej) => {
        // console.log(`[Git Command] Running: ${gitExe} ${args.join(' ')}`);
        // console.log(`[Git Command] CWD: ${comfyDir}`);

        execFile(gitExe, args, {
          cwd: comfyDir,
          env: env,
          maxBuffer: 1024 * 1024 * 10
        }, (error, stdout, stderr) => {
          if (error) {
            const errorMsg = `Command failed (exit code ${error.code}): ${stderr || stdout || error.message}`;
            console.error(`[Git Command] Error: ${errorMsg}`);
            rej(new Error(errorMsg));
          } else {
            res(stdout.trim());
          }
        });
      });
    };

    try {
      if (needsProxy) {
        // Get original remote URL
        let originalUrl = '';
        try {
          originalUrl = await runGitCommand(['remote', 'get-url', 'origin']);
          // console.log(`[Git Proxy] Original URL: ${originalUrl}`);
        } catch (e) {
          // console.log(`[Git Proxy] Could not get remote URL: ${e.message}`);
        }

        // Only modify if it's a GitHub URL
        if (originalUrl && originalUrl.includes('github.com')) {
          // Create proxied URL
          const proxiedUrl = `${gitMirrorUrl}/${originalUrl}`;
          // console.log(`[Git Proxy] Setting proxied URL: ${proxiedUrl}`);

          try {
            // Temporarily change remote to proxied URL
            await runGitCommand(['remote', 'set-url', 'origin', proxiedUrl]);

            // Run the actual command
            const args = command.split(' ');
            const result = await runGitCommand(args);

            // Restore original URL
            await runGitCommand(['remote', 'set-url', 'origin', originalUrl]);
            // console.log(`[Git Proxy] Restored original URL`);

            // console.log(`[Git Command] Success: ${result.substring(0, 100)}`);
            resolve(result);
            return;
          } catch (cmdError) {
            // Restore original URL even on error
            try {
              await runGitCommand(['remote', 'set-url', 'origin', originalUrl]);
            } catch (restoreError) {
              console.error(`[Git Proxy] Failed to restore URL: ${restoreError.message}`);
            }
            throw cmdError;
          }
        }
      }

      // Non-proxy path or non-fetch commands
      const args = command.split(' ');
      const result = await runGitCommand(args);
      // console.log(`[Git Command] Success: ${result.substring(0, 100)}`);
      resolve(result);
    } catch (error) {
      console.error(`[Git Command] Error:`, error);
      reject(error);
    }
  });
});

// Open directory in file explorer
ipcMain.handle('open-directory', async (event, relativePath) => {
  try {
    const comfyDir = getComfyDir();
    const targetPath = relativePath ? path.join(comfyDir, relativePath) : comfyDir;
    const fs = require('fs');

    console.log(`Opening directory: ${targetPath}`);

    // Check if directory exists first
    if (!fs.existsSync(targetPath)) {
      sendLog(`目录不存在: ${targetPath}`, 'error');
      return;
    }

    if (process.platform === 'win32') {
      // Use explorer to open the directory
      // Note: explorer.exe often returns exit code 1 even on success, so we don't check error
      exec(`explorer "${targetPath}"`);
    } else if (process.platform === 'darwin') {
      exec(`open "${targetPath}"`);
    } else {
      exec(`xdg-open "${targetPath}"`);
    }
  } catch (error) {
    console.error('Failed to open directory:', error);
    sendLog(`打开目录失败: ${error.message}`, 'error');
    throw error;
  }
});

// Create model symlink handler
ipcMain.handle('create-model-symlink', async (event, sourcePath) => {
  const fs = require('fs');
  const { promisify } = require('util');
  const execAsync = promisify(exec);

  try {
    const comfyDir = path.join(getComfyDir(), 'ComfyUI');
    const targetPath = path.join(comfyDir, 'models');

    console.log(`[Model Symlink] Source: ${sourcePath}`);
    console.log(`[Model Symlink] Target: ${targetPath}`);

    // Check if source path exists
    if (!fs.existsSync(sourcePath)) {
      return {
        success: false,
        message: 'settings.messages.sourceDirNotExist'
      };
    }

    // Check if target already exists
    if (fs.existsSync(targetPath)) {
      // Check if it's already a symlink
      const stats = fs.lstatSync(targetPath);
      if (stats.isSymbolicLink()) {
        // Remove existing symlink
        fs.unlinkSync(targetPath);
        console.log('[Model Symlink] Removed existing symlink');
      } else {
        // It's a real directory
        return {
          success: false,
          message: 'settings.messages.targetDirExists'
        };
      }
    }

    // Create symlink using mklink
    const command = `mklink /D "${targetPath}" "${sourcePath}"`;
    console.log(`[Model Symlink] Executing: ${command}`);

    try {
      // Try standard execution first (works if Developer Mode is enabled or already Admin)
      await execAsync(command, { shell: 'cmd.exe' });
    } catch (stdErr) {
      console.log('[Model Symlink] Standard creation failed, trying elevation...');

      // Fallback to PowerShell RunAs for UAC prompt
      // We need to escape quotes for the nested command string
      // Command structure: Start-Process cmd -ArgumentList '/c mklink /D "Target" "Source"' -Verb RunAs -WindowStyle Hidden -Wait

      const psTarget = targetPath.replace(/"/g, '`"');
      const psSource = sourcePath.replace(/"/g, '`"');
      const psCommand = `Start-Process cmd -ArgumentList '/c mklink /D "${psTarget}" "${psSource}"' -Verb RunAs -WindowStyle Hidden -Wait`;

      console.log(`[Model Symlink] Elevating: ${psCommand}`);
      await execAsync(psCommand, { shell: 'powershell.exe' });
    }

    // Verify if symlink was actually created
    if (!fs.existsSync(targetPath)) {
      throw new Error('创建失败或用户取消了授权。请尝试以管理员身份运行启动器。');
    }

    sendLog(`模型映射创建成功: ${sourcePath} -> ${targetPath}`, 'system');

    return {
      success: true,
      message: 'settings.messages.symlinkCreated'
    };

  } catch (error) {
    console.error('[Model Symlink] Error:', error);
    // Decode error message if possible or provide generic advice
    const msg = error.message.includes('Command failed')
      ? '权限不足，请尝试以管理员身份运行或在弹出的窗口中允许更改'
      : error.message;

    sendLog(`模型映射创建失败: ${msg}`, 'error');

    return {
      success: false,
      message: 'settings.messages.symlinkCreateFailed',
      error: msg
    };
  }
});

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
ipcMain.handle('open-url', async (event, url) => {
  const { shell } = require('electron');
  // Check if URL is valid to prevent security issues? 
  // For now trust the app is only opening safe links from UI.
  if (url && (url.startsWith('http') || url.startsWith('https'))) {
    await shell.openExternal(url);
  }
});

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

ipcMain.handle('appearance-background', (_event, background) => {
  if (typeof background !== 'string' || !/^#[0-9a-f]{6}$/i.test(background)) return false;
  // Recorded for the next launch only. The page covers the whole client area,
  // so repainting the frame mid-session changes nothing on screen but forces a
  // full native repaint - which reads as a hitch exactly when the palette flips
  // between light and dark.
  rememberWindowBackground(background);
  return true;
});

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
  // Kill ComfyUI process if running (but NOT browser)
  if (comfyProcess && comfyProcess.pid) {
    console.log('Window closing, killing ComfyUI process...');
    try {
      // On Windows, kill ONLY the python process, NOT the entire tree (to avoid killing browser)
      if (process.platform === 'win32') {
        const { execSync } = require('child_process');
        try {
          // /F = force, /PID = process ID (NO /T flag to avoid killing browser)
          execSync(`taskkill /F /PID ${comfyProcess.pid}`, { stdio: 'ignore' });
          console.log('ComfyUI process terminated successfully');

          // Also cleanup related python processes by command line filter
          const comfyDir = getComfyDir();
          execSync(`wmic process where "name='python.exe' and commandline like '%${comfyDir.replace(/\\/g, '\\\\\\\\')}%'" delete`, { stdio: 'ignore' });
        } catch (e) {
          // Process might already be dead, ignore error
          console.log('taskkill completed (process may have already exited)');
        }
      } else {
        // On other platforms, try SIGKILL
        comfyProcess.kill('SIGKILL');
      }
    } catch (e) {
      console.log('Error killing ComfyUI process:', e);
    }
    comfyProcess = null;
  }

  // On macOS, keep app active until user quits explicitly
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
  if (comfyProcess) {
    comfyProcess.kill();
    comfyProcess = null;
  }
});

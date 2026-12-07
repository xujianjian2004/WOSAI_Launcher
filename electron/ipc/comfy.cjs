'use strict';

// ComfyUI process control, git commands and the terminal, split out of main.cjs.
const path = require('path');
const { spawn, exec, execFile } = require('child_process');
const { app } = require('electron');
const environment = require('../environment.cjs');
const { createLineDecoder } = require('../encoding.cjs');

let comfyProcess = null;
let deps = null;

function registerComfyIpc(ctx) {
    deps = ctx;
    const { ipcMain } = require('electron');
    const { sendLog, sendStatus, mergeWithSavedSettings, getComfyDir, describeEnvironment,
        getSettings, psBridgeService, getMainWindow } = ctx;

    // IPC Handlers

    // Start ComfyUI
    ipcMain.handle('start-comfy', async (event, settings, mode) => {
      if (await psBridgeService.isInstalling()) {
        throw new Error('WOSAI-ComfyUI 正在安装或更新，请等待完成后再启动 ComfyUI。');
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
}

module.exports = registerComfyIpc;
module.exports.isRunning = () => Boolean(comfyProcess);

/**
 * Stop the child before the launcher goes away. Windows keeps the python
 * process alive if only the shell is torn down, so the PID is killed directly
 * (never the tree: the browser must survive).
 */
module.exports.stopForQuit = () => {
    if (!comfyProcess) return false;
    const child = comfyProcess;
    comfyProcess = null;
    try {
        if (process.platform === 'win32') {
            const { execSync } = require('child_process');
            execSync(`taskkill /F /PID ${child.pid}`, { stdio: 'ignore' });
        } else {
            child.kill('SIGKILL');
        }
    } catch (_error) { /* the process already exited */ }
    return true;
};

'use strict';

/** Terminal, git, quick-directory and symlink IPC handlers for ComfyUI. */

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { app, shell } = require('electron');
const environment = require('../environment.cjs');
const { buildTerminalScript } = require('../terminal-script.cjs');
const { createModelSymlink, openDirectory } = require('../fs-actions.cjs');
const quickDirectories = require('../quick-directories.cjs');

function registerComfyUtilsIpc(ctx) {
    const { ipcMain } = require('electron');
    const { sendLog, mergeWithSavedSettings, getComfyDir, describeEnvironment } = ctx;

    // Open terminal
    ipcMain.handle('open-terminal', async (event, settings) => {
        let tempDir = '';
        try {
            const effectiveSettings = mergeWithSavedSettings(settings);
            const comfyDir = getComfyDir(effectiveSettings);
            const envInfo = describeEnvironment(comfyDir, effectiveSettings);
            // Each terminal gets its own staging folder: cmd.exe reads batch files
            // by byte offset while executing (and `cmd /k` keeps the script open),
            // so reusing one shared .bat path would corrupt concurrent terminals.
            tempDir = fs.mkdtempSync(path.join(app.getPath('temp'), 'wosai-term-'));
            const batchPath = path.join(tempDir, 'launch_terminal.bat');
            const scriptContent = buildTerminalScript({ comfyDir, envInfo, settings: effectiveSettings });
            fs.writeFileSync(batchPath, scriptContent, 'utf8');

            // Spawn the batch file in a new window using 'start'
            const termChild = spawn('cmd.exe', ['/c', 'start', 'cmd.exe', '/c', batchPath], {
                detached: true,
                stdio: 'ignore',
                windowsHide: true
            });
            termChild.unref();

            // Best-effort cleanup once the terminal has started; a still-open batch
            // file is simply left alone and never shared with future terminals.
            const cleanupTimer = setTimeout(
                () => {
                    try {
                        fs.rmSync(tempDir, { recursive: true, force: true });
                    } catch (_cleanupError) {
                        /* still locked by an active terminal */
                    }
                },
                5 * 60 * 1000
            );
            if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

            sendLog('已打开终端窗口', 'system');
        } catch (error) {
            if (tempDir) {
                try {
                    fs.rmSync(tempDir, { recursive: true, force: true });
                } catch (_cleanupError) {
                    /* best effort */
                }
            }
            sendLog(`打开终端失败: ${error.message}`, 'error');
            throw error;
        }
    });

    // Git commands — validation, bounded exec and proxy rewrite live in
    // electron/git-command.cjs so the security boundary is unit-testable.
    ipcMain.handle('git-command', async (event, command, settings) => {
        const fs = require('fs');
        const gitCommand = require('../git-command.cjs');
        const safeSettings = settings && typeof settings === 'object' ? settings : {};
        const rootDir = getComfyDir(safeSettings);
        const comfyDir = path.join(rootDir, 'ComfyUI');
        const gitInfo = environment.resolveGit(rootDir, safeSettings, fs, process.env);
        const env = require('../git-safe-dir.cjs').applySafeDirEnv(
            { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
            rootDir
        );
        return gitCommand.execute({
            command,
            comfyDir,
            gitExe: gitInfo.executable,
            env,
            settings: safeSettings
        });
    });

    // Resolved dashboard quick entries (Desktop shared dirs + local fallback).
    ipcMain.handle('quick-directories', async () => {
        try {
            const comfyDir = getComfyDir(mergeWithSavedSettings({}));
            return quickDirectories.resolveQuickDirectories({
                comfyRoot: comfyDir,
                appDataDir: process.env.APPDATA
            });
        } catch (error) {
            sendLog(`读取快捷目录失败: ${error.message}`, 'error');
            return [];
        }
    });

    // Open directory in file explorer
    ipcMain.handle('open-directory', async (event, relativePath) => {
        const comfyDir = getComfyDir(mergeWithSavedSettings({}));
        const allowedAbsolutePaths = quickDirectories
            .resolveQuickDirectories({
                comfyRoot: comfyDir,
                appDataDir: process.env.APPDATA
            })
            .map((entry) => entry.path);
        const result = await openDirectory({
            root: comfyDir,
            relativePath,
            allowedAbsolutePaths,
            shell
        });
        if (!result.ok) {
            if (result.code === 'OPEN_FAILED') console.error('[open-directory]', result.message);
            sendLog(result.message, 'error');
        }
    });

    // Create model symlink handler
    ipcMain.handle('create-model-symlink', async (event, sourcePath) => {
        const result = createModelSymlink({ comfyRoot: getComfyDir(), sourcePath });
        if (result.success) {
            sendLog(
                `模型映射创建成功: ${sourcePath} -> ${path.join(getComfyDir(), 'ComfyUI', 'models')}`,
                'system'
            );
            return { success: true, message: result.message };
        }
        if (result.error) {
            console.error('[Model Symlink] Error:', result.error);
            sendLog(`模型映射创建失败: ${result.error}`, 'error');
            return { success: false, message: result.message, error: result.error };
        }
        return { success: false, message: result.message };
    });
}

module.exports = registerComfyUtilsIpc;

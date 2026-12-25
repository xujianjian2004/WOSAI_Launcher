const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron');
const { createWindowState } = require('./window-state.cjs');
const { createTrayController } = require('./tray.cjs');
const { createMainWindow } = require('./window-factory.cjs');
const { createFloatWindowController } = require('./float-window.cjs');
const path = require('path');
const environment = require('./environment.cjs');
const envModel = require('./environments.cjs');
const { sanitizeLogText } = require('./encoding.cjs');
const proxyService = require('./proxy-service.cjs');
const hotkeyService = require('./hotkey-service.cjs');

// ── Boot-time update worker ───────────────────────────────────────────────────
// If this process was launched to apply a staged update, run the swap and exit
// before the UI starts. (No top-level `return`: main.cjs is also loaded as raw
// source under a vm in tests, where that is a SyntaxError. We set a flag and
// guard the window/IPC startup instead.)
// process.argv is guarded because the minimal vm harness omits it.
const _argv = Array.isArray(process.argv) ? process.argv : [];
let _isUpdateWorker = false;
let _isCliMode = false;
{
    const _parsed = _argv.includes('--wosai-apply-update')
        ? require('./update-service.cjs').parseApplyArgv(_argv)
        : null;
    if (_parsed) {
        _isUpdateWorker = true;
        const _update = require('./update-service.cjs');
        const _targetExe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
        _update
            .applyPendingUpdate({
                stagedExe: _parsed.stagedExe,
                currentExe: _targetExe,
                fromPid: _parsed.fromPid,
                log: (msg) => console.log('[update-worker]', msg)
            })
            .then((applied) => {
                if (applied) {
                    try {
                        require('child_process')
                            .spawn(_targetExe, [], {
                                detached: true,
                                stdio: 'ignore',
                                env: { ...process.env, WOSAI_UPDATED: '1' }
                            })
                            .unref();
                    } catch (e) {
                        console.error('[update-worker] relaunch failed:', e);
                    }
                }
                process.exit(applied ? 0 : 1);
            })
            .catch(() => process.exit(1));
    }
}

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

// ── Console capture ─────────────────────────────────────────────────────────
// The portable build has no attached console; without this, every [Scope]
// diagnostic would be silently lost. Attach before anything logs (the render
// guard below already does), and include the tail in diagnostics bundles.
const { sink: logSink } = require('./log-sink.cjs');
try {
    logSink.attach(path.join(getLauncherDir(), '.launcher'));
} catch (_e) {
    /* logging must never boot-fail */
}

// ── Render guard ────────────────────────────────────────────────────────────
// Must run at module load, before app.whenReady(), because the GPU flags
// (disableHardwareAcceleration / commandLine switches) only take effect before
// Chromium spins up. The guard escalates auto→compat→safe after a graphics
// crash and auto-promotes back after several clean exits.
const renderGuard = require('./render-guard.cjs');
let _bootModeInfo = { mode: 'auto', escalated: false, safeUi: false };
try {
    _bootModeInfo = renderGuard.prepare(getLauncherDir(), app, {
        version: app.getVersion(),
        log: (message) => console.log('[render_guard]', message)
    });
} catch (error) {
    console.error('[render_guard] prepare failed:', error);
}

// 缓存 ComfyUI 目录路径，避免重复检测和日志输出（仅用于自动检测）
let _cachedComfyDir = null;
function resetComfyDirCache() {
    _cachedComfyDir = null;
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
    // Fall back through the (cached) settings so a fresh call never re-reads the
    // file from disk; only the multi-environment model decides the active install.
    const configured =
        settings && typeof settings.comfyDir === 'string' && settings.comfyDir.trim()
            ? settings.comfyDir.trim()
            : String(getSettings().comfyDir || '').trim();

    if (configured) {
        const configuredPath = path.resolve(configured);
        const usable =
            environment.looksLikeComfyRoot(configuredPath, fs) ||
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

// Keep a global reference of the window object. The live ComfyUI child handle
// is owned by electron/ipc/comfy.cjs, not by this module.
let mainWindow;
// Assigned during IPC bootstrap; the window factory reads it lazily via the proxy below.
let wosaiServiceRef = null;

// Close-to-tray / quit prompt. `isQuitting` marks a real quit in progress so the
// window close handler stops intercepting it; `tray` is created lazily the first
// time the window is hidden to it; `closeActionPreference` is the remembered
// choice ('quit' | 'tray' | null) that skips the prompt on later closes.
let isQuitting = false;
let closeActionPreference = null;

// The window paints its own background before the renderer has any tokens, so
// the colour the interface last asked for is remembered between launches.
const windowState = createWindowState({
    filePath: () => path.join(getLauncherDir(), '.launcher', 'window.json'),
    isPackaged: () => app.isPackaged,
    nativeTheme
});
const { readWindowConfig, readWindowBackground, rememberWindowBackground } = windowState;
const { updateWindowConfig } = windowState;

// Always-on-top desktop float window (task progress + ComfyUI status). It
// outlives main-window minimize-to-tray; a real quit tears it down.
const floatWindow = createFloatWindowController({
    app,
    getLauncherDir,
    getMainWindow: () => mainWindow,
    readWindowConfig,
    updateWindowConfig,
    isQuitting: () => isQuitting
});

// Native window material (Win11 Mica/Acrylic). The choice lives in window.json
// next to the remembered background — it is window cosmetics, not app settings —
// and the resolver is the single source of truth shared with the renderer, so
// the CSS glass layer and DWM always agree.
const { createWindowMaterial } = require('./window-material.cjs');
const windowMaterial = createWindowMaterial({
    read: readWindowConfig,
    persist: updateWindowConfig,
    isSafeUi: () => Boolean(_bootModeInfo.safeUi),
    setOn: (win, material) => win.setBackgroundMaterial(material),
    baseColor: readWindowBackground
});

// The remembered close choice ('quit' | 'tray' | null). Kept in memory so it
// works within a session even in development, and persisted when packaged.
function writeCloseAction(action) {
    closeActionPreference = action;
    updateWindowConfig({ closeAction: action });
}

// The tray is created on demand (first minimize-to-tray) so there is no icon in
// the notification area unless the user actually parked the window there.
const trayController = createTrayController({
    getWindow: () => mainWindow,
    onQuit: () => quitApp(),
    iconPath: path.join(__dirname, '../public/icon.ico')
});
const hideToTray = trayController.hideToTray;

// A real quit: stop intercepting the close, then close the window so the normal
// teardown (kill ComfyUI, window-all-closed) runs.
function quitApp() {
    isQuitting = true;
    floatWindow.destroy();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    else app.quit();
}

// Global hotkey handlers (Astral-style): show/hide is decided here, start/stop
// is pushed to the renderer which owns the real launch flow and its guards.
const hotkeyHandlers = {
    toggleWindow: () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (mainWindow.isVisible() && !mainWindow.isMinimized()) hideToTray();
        else {
            mainWindow.show();
            mainWindow.focus();
        }
    },
    startStop: () => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('hotkey-start-stop');
    }
};

function createWindow() {
    mainWindow = createMainWindow({
        app,
        readWindowBackground,
        windowMaterial,
        getIsQuitting: () => isQuitting,
        getClosePreference: () => closeActionPreference,
        wosaiService: wosaiServiceRef,
        sendLog,
        renderGuard,
        getLauncherDir,
        hideToTray,
        onClosed: () => {
            mainWindow = null;
            if (isQuitting) floatWindow.destroy();
        }
    });
}

// Helper function to send logs to renderer.
// ComfyUI can emit hundreds of stdout lines per second at startup; one IPC
// message per line floods the renderer's React pipeline (each send triggers a
// setState + re-render). Entries coalesce in a short window and travel as one
// array payload; the renderer applies a batch in a single state update.
const { createLogBatcher } = require('./log-batcher.cjs');
const logBatcher = createLogBatcher((batch) => {
    if (mainWindow && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send('log', batch);
    }
});

function sendLog(message, type = 'info') {
    if (!mainWindow || !mainWindow.webContents || mainWindow.webContents.isDestroyed()) return;
    // Replace emoji / box-drawing characters that the monospace console has no
    // glyph for (rendered as "□?" tofu) with monospace-safe ASCII equivalents.
    logBatcher.push({ message: sanitizeLogText(message), type, ts: Date.now() });
}

// Notify the renderer about the ComfyUI process lifecycle so the UI never has
// to guess the state from log text.
function sendStatus(phase, detail = {}) {
    const payload = { phase, ...detail };
    if (mainWindow && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send('comfy-status', payload);
    }
    floatWindow.sendComfyStatus(payload);
}

// Open external URL

// Config persistence
const configPath = path.join(getLauncherDir(), 'launcher-settings.json');

// Default settings — single source shared with the renderer (electron/defaults.json).
const defaultSettings = require('./defaults.json');

// Merge settings coming from the UI with the saved configuration. Empty path
// fields in the UI must not erase a saved override (e.g. comfyDir) during a
// race with the initial settings load.
function mergeWithSavedSettings(settings) {
    const merged = getSettings();
    for (const [key, value] of Object.entries(settings || {})) {
        if (value === undefined || value === null) continue;
        if (
            typeof value === 'string' &&
            value.trim() === '' &&
            typeof merged[key] === 'string' &&
            merged[key].trim() !== ''
        ) {
            continue;
        }
        merged[key] = value;
    }
    return merged;
}

// getSettings is on the hot path (hardware poll every 5s, and every IPC handler
// that resolves the environment). Reading + parsing the JSON synchronously on the
// main thread costs ~0.15ms on a fast disk but can spike to tens of ms on a slow
// / portable / antivirus-scanned drive. Memoize by file mtime+size so repeated
// calls in a burst (or between saves) are free, and invalidate explicitly on our
// own writes so a same-millisecond save is never missed.
let _settingsCache = { mtimeMs: -1, size: -1, value: null };
function invalidateSettingsCache() {
    _settingsCache = { mtimeMs: -1, size: -1, value: null };
}

// Helper: Get settings with defaults
function getSettings() {
    const fs = require('fs');
    let stat = null;
    try {
        stat = fs.statSync(configPath);
    } catch (_e) {
        stat = null;
    }

    // No settings file yet: cheap defaults, no read.
    if (!stat) {
        return envModel.expandActive({ ...defaultSettings });
    }

    let parsed;
    if (
        _settingsCache.value &&
        _settingsCache.mtimeMs === stat.mtimeMs &&
        _settingsCache.size === stat.size
    ) {
        parsed = _settingsCache.value;
    } else {
        try {
            parsed = { ...defaultSettings, ...JSON.parse(fs.readFileSync(configPath, 'utf-8')) };
            _settingsCache = { mtimeMs: stat.mtimeMs, size: stat.size, value: parsed };
        } catch (e) {
            console.error('Failed to load settings:', e);
            // Don't poison the cache with defaults on a transient parse error: fall back
            // for this call only, so the next correct read is picked up.
            return envModel.expandActive({ ...defaultSettings });
        }
    }
    // expandActive is ~0.0001ms and returns a fresh object, so callers (merge…) may
    // mutate the result without touching the cached parsed value.
    return envModel.expandActive(parsed);
}

/**
 * Neutralize git "detected dubious ownership" for every child we spawn, scoped
 * to the active pack directory via GIT_CONFIG_* env vars (never the user's
 * global gitconfig, never the `*` wildcard). Must re-run whenever settings or
 * the active environment change; all service run() helpers copy process.env.
 */
function applyGitSafeDir() {
    try {
        require('./git-safe-dir.cjs').applySafeDirEnv(process.env, getComfyDir(getSettings()));
    } catch (error) {
        console.error('[git-safe-dir] apply failed:', error);
    }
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
// ── Headless CLI branch ───────────────────────────────────────────────────────
// `--wosai-cli <command>` prints JSON and exits without starting the GUI.
{
    const { runCliBranch } = require('./cli-entry.cjs');
    _isCliMode = runCliBranch({
        argv: _argv,
        app,
        logSink,
        getLauncherDir,
        getComfyDir,
        getSettings,
        configPath
    });
}

app.whenReady().then(async () => {
    if (_isUpdateWorker || _isCliMode) return;
    closeActionPreference = readWindowConfig().closeAction || null;
    // One-shot registry probe (system transparency effects) before the window
    // exists, so the very first paint already carries the right material.
    await windowMaterial.probe();
    // Apply the saved HTTP proxy (if any) before the first window renders, so the
    // registry / GitHub API requests use it too.
    try {
        proxyService.apply(getSettings(), require('electron').session.defaultSession);
    } catch (error) {
        console.error('[proxy] startup apply failed:', error);
    }
    // Watchdog: detect main-process stalls (blocked UI) and log what was running.
    try {
        require('./stall-probe.cjs').start(getLauncherDir());
    } catch (error) {
        console.warn('[Main] stall-probe start failed:', error.message);
    }
    // Pack-scoped git safe.directory for every inherited child (plugin scans,
    // kernel upgrades, installer, the git-command IPC all copy process.env).
    applyGitSafeDir();
    createWindow();
    floatWindow.init();
    // Register the user's global hotkeys (must run after app ready).
    try {
        hotkeyService.applyHotkeys(getSettings(), hotkeyHandlers);
    } catch (_e) {
        /* best effort */
    }

    app.on('activate', () => {
        // On macOS, re-create window when dock icon is clicked
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

// Quit when all windows are closed
let quitFallbackTimer = null;
function scheduleQuitFallback() {
    if (quitFallbackTimer) return;
    // Only a last-resort guard for detached grandchildren (concurrently, vite):
    // a short timer used to call process.exit(0) unconditionally and cut off
    // will-quit's log flush, render-guard bookkeeping and tray teardown.
    quitFallbackTimer = setTimeout(() => {
        quitFallbackTimer = null;
        console.warn('[Main] Quit cleanup exceeded 5000ms; forcing exit.');
        process.exit(0);
    }, 5000);
    quitFallbackTimer.unref?.();
}
function clearQuitFallback() {
    if (quitFallbackTimer) {
        clearTimeout(quitFallbackTimer);
        quitFallbackTimer = null;
    }
}

app.on('window-all-closed', () => {
    // ComfyUI is a child process; it must not outlive the launcher window.
    void comfyIpc.stopForQuit();

    if (process.platform !== 'darwin') {
        app.quit();
        scheduleQuitFallback();
    }
});

// Get launcher version from package.json and build-info.json
const { readLauncherVersion } = require('./launcher-version.cjs');
ipcMain.handle('get-launcher-version', async () =>
    readLauncherVersion({ baseDir: __dirname, appVersion: app.getVersion() })
);

// IPC surface: one bootstrap builds the shared context and registers every domain.
const comfyIpc = require('./ipc/comfy.cjs');
const { bootstrapIpc } = require('./ipc-index.cjs');
const { wosaiService } = bootstrapIpc({
    sendLog,
    sendStatus,
    getSettings,
    mergeWithSavedSettings,
    getComfyDir,
    getLauncherDir,
    describeEnvironment,
    resolvePythonForSettings,
    configPath,
    comfyIpc,
    floatWindow,
    getMainWindow: () => mainWindow,
    applyGitSafeDir,
    rememberWindowBackground,
    windowMaterial,
    resetComfyDirCache,
    invalidateSettingsCache,
    applyProxy: (settings) => proxyService.apply(settings, require('electron').session.defaultSession),
    applyHotkeys: (settings) => hotkeyService.applyHotkeys(settings, hotkeyHandlers)
});
wosaiServiceRef = wosaiService;

// The close prompt's three choices, decided in the renderer. `remember` stores
// the pick so later closes skip the prompt entirely.
// The stored close behaviour, for the settings row that shows/pins it.
ipcMain.handle('close-action-get', () => closeActionPreference || 'ask');

ipcMain.handle('window-close-action', (_event, payload) => {
    const action = payload && payload.action;
    if (action !== 'quit' && action !== 'tray' && action !== 'cancel') return false;
    // rememberOnly: the settings page changing the stored behaviour without
    // actually closing or hiding anything right now.
    if (payload.rememberOnly) {
        writeCloseAction(action === 'cancel' ? null : action);
        return true;
    }
    if (payload.remember) writeCloseAction(action === 'cancel' ? null : action);
    if (action === 'quit') quitApp();
    else if (action === 'tray') hideToTray();
    return true;
});

// Tear the tray down on quit so no stale icon lingers in the notification area.
app.on('will-quit', () => {
    clearQuitFallback();
    trayController.destroy();
    hotkeyService.unregisterAll();
    // Deliver any queued log lines while the window is still alive.
    logBatcher.flush();
    try {
        logSink.flush();
    } catch (_e) {
        /* best effort */
    }
    // Graceful exit: record a clean session so the render guard can auto-promote.
    try {
        renderGuard.finish(getLauncherDir());
    } catch (_error) {
        /* best effort */
    }
});

// A GPU (or utility) child process dying with 'crashed'/'oom' is the Electron
// analogue of the Qt graphics crash; persist it immediately so the next launch
// escalates, even if this process is about to go unresponsive.
app.on('child-process-gone', (event, details) => {
    if (!details) return;
    const graphics = details.type === 'GPU' || details.type === 'gpu-process';
    const bad = details.reason === 'crashed' || details.reason === 'oom';
    if (graphics && bad) renderGuard.recordGraphicsCrash(getLauncherDir(), `gpu:${details.reason}`);
});

// Handle app quit
app.on('before-quit', (event) => {
    if (wosaiService.isBusy()) {
        event.preventDefault();
        return;
    }
    // app.quit() 不只来自 quitApp()（如自更新安装后重启），这里统一标记真实退出，
    // 让主窗口与浮窗的关闭拦截放行，否则浮窗会取消整个退出流程。
    isQuitting = true;
    void comfyIpc.stopForQuit();
});

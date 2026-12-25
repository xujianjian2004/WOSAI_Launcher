'use strict';

/**
 * Always-on-top desktop float window: a compact frameless, transparent window
 * showing ComfyUI status and background task progress. The main renderer owns
 * the task reducer and mirrors its state here; this module owns window
 * lifecycle, position/size clamping and the state relay to the float renderer.
 */
const path = require('path');
const { BrowserWindow, screen } = require('electron');

const WIDTH = 304;
const DEFAULT_HEIGHT = 120;
const MIN_HEIGHT = 56;
const MAX_HEIGHT = 600;
const MAX_TASKS = 12;
const TASK_KINDS = new Set(['install', 'package', 'env', 'backup', 'extension']);

function clampNumber(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, Math.round(number)));
}

function sanitizeTasks(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, MAX_TASKS).flatMap((task) => {
        if (!task || typeof task !== 'object' || typeof task.id !== 'string' || !task.id) return [];
        const labelVars = {};
        if (task.labelVars && typeof task.labelVars === 'object') {
            for (const [key, value] of Object.entries(task.labelVars).slice(0, 8)) {
                if (typeof value === 'string' || typeof value === 'number') labelVars[key] = value;
            }
        }
        return [
            {
                id: task.id.slice(0, 120),
                kind: TASK_KINDS.has(task.kind) ? task.kind : 'env',
                label: typeof task.label === 'string' ? task.label.slice(0, 200) : '',
                labelKey: typeof task.labelKey === 'string' ? task.labelKey.slice(0, 120) : undefined,
                labelVars: Object.keys(labelVars).length ? labelVars : undefined,
                percent:
                    typeof task.percent === 'number' && Number.isFinite(task.percent)
                        ? Math.max(0, Math.min(100, Math.round(task.percent)))
                        : null,
                detail: typeof task.detail === 'string' ? task.detail.slice(0, 300) : undefined,
                state: task.state === 'done' || task.state === 'failed' ? task.state : 'running',
                startedAt: typeof task.startedAt === 'number' ? task.startedAt : Date.now()
            }
        ];
    });
}

function createFloatWindowController({
    app,
    getMainWindow,
    readWindowConfig,
    updateWindowConfig,
    isQuitting
}) {
    let win = null;
    // Default on first launch; an explicit close persists false for later runs.
    let enabled = readWindowConfig().floatWindowEnabled !== false;
    let lastTasks = [];
    let lastThemeId = '';
    let lastLanguage = '';
    let lastComfyStatus = null;
    let moveTimer = null;

    const isDev = () => !app.isPackaged;

    function notifyMain() {
        const main = getMainWindow();
        if (main && !main.isDestroyed() && main.webContents && !main.webContents.isDestroyed()) {
            main.webContents.send('float-window-state', { enabled });
        }
    }

    function sendSync() {
        if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
            win.webContents.send('float-sync', {
                tasks: lastTasks,
                themeId: lastThemeId,
                language: lastLanguage
            });
        }
    }

    function savedPosition() {
        const saved = readWindowConfig().floatPosition;
        try {
            if (
                saved &&
                Number.isFinite(saved.x) &&
                Number.isFinite(saved.y) &&
                screen.getAllDisplays().some((display) => {
                    const area = display.workArea;
                    return (
                        saved.x >= area.x - 80 &&
                        saved.x < area.x + area.width - 60 &&
                        saved.y >= area.y - 80 &&
                        saved.y < area.y + area.height - 40
                    );
                })
            ) {
                return { x: Math.round(saved.x), y: Math.round(saved.y) };
            }
            const area = screen.getPrimaryDisplay().workArea;
            return {
                x: Math.round(area.x + area.width - WIDTH - 16),
                y: Math.round(area.y + area.height - DEFAULT_HEIGHT - 16)
            };
        } catch (_error) {
            return { x: 40, y: 40 };
        }
    }

    function savePosition() {
        if (!win || win.isDestroyed()) return;
        try {
            const [x, y] = win.getPosition();
            updateWindowConfig({ floatPosition: { x, y } });
        } catch (_error) {
            /* window gone mid-move */
        }
    }

    function ensureWindow() {
        if (win && !win.isDestroyed()) {
            win.showInactive();
            return win;
        }
        const position = savedPosition();
        win = new BrowserWindow({
            width: WIDTH,
            height: DEFAULT_HEIGHT,
            x: position.x,
            y: position.y,
            frame: false,
            transparent: true,
            backgroundColor: '#00000000',
            resizable: false,
            movable: true,
            minimizable: false,
            maximizable: false,
            fullscreenable: false,
            skipTaskbar: true,
            alwaysOnTop: true,
            hasShadow: false,
            focusable: true,
            show: false,
            title: 'WOSAI',
            webPreferences: {
                nodeIntegration: false,
                contextIsolation: true,
                preload: path.join(__dirname, 'preload.bundle.cjs')
            }
        });
        win.setAlwaysOnTop(true, 'floating');
        try {
            win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        } catch (_error) {
            /* not supported on every shell */
        }
        win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        win.webContents.on('will-navigate', (event) => event.preventDefault());
        win.on('moved', () => {
            if (moveTimer) clearTimeout(moveTimer);
            moveTimer = setTimeout(() => {
                moveTimer = null;
                savePosition();
            }, 250);
            moveTimer.unref?.();
        });
        win.on('close', (event) => {
            if (isQuitting()) return;
            event.preventDefault();
            setEnabled(false);
        });
        win.on('closed', () => {
            win = null;
        });
        win.once('ready-to-show', () => {
            if (win && !win.isDestroyed()) {
                sendSync();
                if (lastComfyStatus) win.webContents.send('comfy-status', lastComfyStatus);
                win.showInactive();
            }
        });
        if (isDev()) {
            const devUrl = 'http://127.0.0.1:5174/index.html?float=1';
            win.loadURL(devUrl).catch((error) => {
                console.error('[FloatWindow] Failed to load dev page:', error?.message || error);
            });
        } else {
            // Same packaged location as the main window: the built renderer lives
            // inside the app package (app.asar/dist), not next to the portable exe.
            const indexPath = path.join(__dirname, '../dist/index.html');
            win.loadFile(indexPath, { query: { float: '1' } }).catch((error) => {
                console.error('[FloatWindow] Failed to load page:', error?.message || error);
            });
        }
        return win;
    }

    function destroyWindow() {
        if (moveTimer) {
            clearTimeout(moveTimer);
            moveTimer = null;
        }
        const target = win;
        win = null;
        if (target && !target.isDestroyed()) target.destroy();
    }

    function setEnabled(next) {
        const value = Boolean(next);
        if (value === enabled) {
            if (value) ensureWindow();
            return { enabled };
        }
        enabled = value;
        updateWindowConfig({ floatWindowEnabled: enabled });
        if (enabled) ensureWindow();
        else destroyWindow();
        notifyMain();
        return { enabled };
    }

    function init() {
        if (enabled) ensureWindow();
    }

    function getState() {
        return {
            enabled,
            tasks: lastTasks,
            themeId: lastThemeId,
            language: lastLanguage,
            comfyStatus: lastComfyStatus
        };
    }

    function sync(payload) {
        if (!payload || typeof payload !== 'object') return;
        if (Array.isArray(payload.tasks)) lastTasks = sanitizeTasks(payload.tasks);
        if (typeof payload.themeId === 'string') lastThemeId = payload.themeId.slice(0, 40);
        if (typeof payload.language === 'string') lastLanguage = payload.language.slice(0, 10);
        sendSync();
    }

    function sendComfyStatus(status) {
        if (!status || typeof status !== 'object') return;
        lastComfyStatus = {
            phase: typeof status.phase === 'string' ? status.phase.slice(0, 20) : 'stopped',
            ...(Number.isFinite(status.port) ? { port: Math.round(status.port) } : {}),
            ...(Number.isFinite(status.pid) ? { pid: Math.round(status.pid) } : {}),
            ...(Number.isFinite(status.code) ? { code: Math.round(status.code) } : {}),
            ...(status.adopted ? { adopted: true } : {})
        };
        if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
            win.webContents.send('comfy-status', lastComfyStatus);
        }
    }

    function resize(height) {
        if (!win || win.isDestroyed()) return;
        const nextHeight = clampNumber(height, MIN_HEIGHT, MAX_HEIGHT, DEFAULT_HEIGHT);
        let bounds;
        try {
            bounds = win.getBounds();
        } catch (_error) {
            return;
        }
        if (bounds.height === nextHeight) return;
        // Keep the bottom edge fixed so new task cards grow upward instead of
        // pushing the panel off the bottom of the screen.
        const bottom = bounds.y + bounds.height;
        let y = bottom - nextHeight;
        try {
            const area = screen.getDisplayMatching(bounds).workArea;
            y = Math.max(area.y + 8, Math.min(y, area.y + area.height - nextHeight - 8));
        } catch (_error) {
            /* keep computed y */
        }
        win.setBounds({ x: bounds.x, y, width: bounds.width, height: nextHeight });
    }

    function focusMain() {
        const main = getMainWindow();
        if (!main || main.isDestroyed()) return;
        if (main.isMinimized()) main.restore();
        main.show();
        main.focus();
    }

    function destroy() {
        destroyWindow();
    }

    return {
        init,
        setEnabled,
        getState,
        sync,
        sendComfyStatus,
        resize,
        focusMain,
        destroy,
        isEnabled: () => enabled
    };
}

module.exports = { createFloatWindowController, sanitizeTasks, WIDTH, MIN_HEIGHT, MAX_HEIGHT };

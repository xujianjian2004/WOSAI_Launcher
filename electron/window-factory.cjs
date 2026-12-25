'use strict';

/**
 * Create the main BrowserWindow and wire its security envelope: sandboxed
 * preload bundle, external-link guard, origin-locked navigation, render-guard
 * hooks and the close/tray prompt.
 */
const path = require('path');
const { BrowserWindow } = require('electron');
const { safeExternalUrl } = require('./safe-external-url.cjs');

function createMainWindow({
    app,
    readWindowBackground,
    windowMaterial,
    getIsQuitting,
    getClosePreference,
    psBridgeService,
    sendLog,
    renderGuard,
    getLauncherDir,
    hideToTray,
    onClosed
}) {
    // Native material (Win11 Mica/Acrylic) needs a see-through window base: the
    // DWM backdrop only shows where the web content paints transparent. Without
    // it, keep the remembered solid colour — it is the anti-white-flash anchor.
    const material = windowMaterial ? windowMaterial.resolve() : { active: false, resolved: 'none' };
    const win = new BrowserWindow({
        width: 1200,
        height: 800,
        minWidth: 1000,
        minHeight: 700,
        frame: false,
        backgroundColor: material.active ? '#00000000' : readWindowBackground(),
        ...(material.active ? { show: false, backgroundMaterial: material.resolved } : {}),
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            // Sandbox-safe: the contract table is inlined by scripts/build-preload.cjs
            // (a sandboxed preload cannot require local files).
            preload: path.join(__dirname, 'preload.bundle.cjs')
        },
        icon: path.join(__dirname, '../public/icon.ico'),
        title: 'WOSAI 万象启动器'
    });

    if (material.active) {
        // Ready-to-show gates the first paint (a transparent window would briefly
        // flash bare wallpaper); the timer is the bail-out if loading ever stalls.
        let shown = false;
        const reveal = () => {
            if (shown || win.isDestroyed()) return;
            shown = true;
            win.show();
        };
        win.once('ready-to-show', reveal);
        setTimeout(reveal, 2500).unref?.();
        // Electron loses the backdrop across hide→show on some drivers; re-assert
        // the resolved material every time the window comes back.
        const reapply = () => {
            if (win.isDestroyed()) return;
            try {
                win.setBackgroundMaterial(windowMaterial.resolve().resolved);
            } catch (_error) {
                /* old-shell no-op */
            }
        };
        win.on('show', reapply);
        win.on('restore', reapply);
    }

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

        win.loadURL(devServerUrl).catch((err) => {
            console.error('Failed to load dev server:', err);
            console.log('Make sure Vite dev server is running at http://127.0.0.1:5174');
        });
    } else {
        // Production mode: load from built files
        const indexPath = path.join(__dirname, '../dist/index.html');
        console.log('[Main] Loading production file:', indexPath);
        win.loadFile(indexPath).catch((err) => {
            console.error('[Main] Failed to load index.html:', err);
        });
    }

    // Decide what "close" means: a real quit lets it through; a remembered tray
    // choice parks the window; otherwise the renderer is asked to show the close
    // prompt. The node transaction must finish before any close is allowed.
    win.on('close', (event) => {
        if (getIsQuitting()) return;
        if (psBridgeService.isBusy()) {
            event.preventDefault();
            sendLog('WOSAI-ComfyUI 正在安装或更新，请等待完成后再关闭启动器。', 'system');
            return;
        }
        const preference = getClosePreference();
        if (preference === 'tray') {
            event.preventDefault();
            hideToTray();
            return;
        }
        if (preference === 'quit') return;
        event.preventDefault();
        if (!win.isDestroyed()) win.webContents.send('close-requested');
    });

    win.on('closed', () => onClosed());

    // Handle navigation errors
    win.webContents.on('did-fail-load', (event, errorCode, errorDescription) => {
        console.error('Failed to load:', errorCode, errorDescription);
    });

    // Handle external links - open in system default browser
    const { shell } = require('electron');

    // Handle window.open() and target="_blank" links
    win.webContents.setWindowOpenHandler(({ url }) => {
        const safe = safeExternalUrl(url);
        if (safe) {
            console.log('[Main] External link clicked:', safe);
            shell.openExternal(safe).catch((error) => {
                console.warn('[Main] Failed to open external URL:', error?.message || error);
            });
        }
        return { action: 'deny' }; // Prevent Electron from opening new window
    });

    // Handle navigation to external URLs. The renderer is the trust boundary for
    // the full electronAPI bridge, so navigation must stay inside the app's own
    // origin: an attacker-controlled file:// page (or any other scheme) loaded in
    // this window would receive the entire preload API.
    const appFileRoot = path.resolve(path.join(__dirname, '../dist')) + path.sep;
    win.webContents.on('will-navigate', (event, rawUrl) => {
        let url;
        try {
            url = new URL(rawUrl);
        } catch (_error) {
            event.preventDefault();
            return;
        }
        if (isDev && url.origin === 'http://127.0.0.1:5174') return; // vite dev server
        if (url.protocol === 'file:') {
            let filePath;
            try {
                filePath = decodeURIComponent(url.pathname);
            } catch (_error) {
                filePath = url.pathname;
            }
            if (path.resolve(filePath).startsWith(appFileRoot)) return; // the app's own bundle
            event.preventDefault();
            return;
        }
        if (url.protocol === 'http:' || url.protocol === 'https:') {
            console.log('[Main] Navigating to external URL:', rawUrl);
            event.preventDefault();
            shell.openExternal(url.toString()).catch((error) => {
                console.warn('[Main] Failed to open external URL:', error?.message || error);
            });
            return;
        }
        // Anything else (javascript:, data:, custom schemes): block outright.
        event.preventDefault();
    });

    // Render-guard hooks: once the UI paints we mark the session running; if the
    // renderer process dies abnormally that is a graphics-class crash signal worth
    // escalating from on the next launch.
    win.webContents.once('did-finish-load', () => {
        renderGuard.markRunning(getLauncherDir());
    });
    win.webContents.on('render-process-gone', (event, details) => {
        if (details && details.reason !== 'clean-exit') {
            renderGuard.recordGraphicsCrash(getLauncherDir(), `renderer-gone:${details.reason}`);
        }
    });

    return win;
}

module.exports = { createMainWindow };

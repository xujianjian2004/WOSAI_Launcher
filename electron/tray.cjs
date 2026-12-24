'use strict';

/**
 * Lazily-created system tray: there is no notification-area icon unless the
 * user actually parked the window there. A single click restores the window.
 */
const { Tray, Menu, nativeImage } = require('electron');

function createTrayController({ getWindow, onQuit, iconPath, title = 'WOSAI 万象启动器' }) {
    let tray = null;

    const showFromTray = () => {
        const win = getWindow();
        if (win && !win.isDestroyed()) {
            win.show();
            win.focus();
        }
    };

    const ensureTray = () => {
        if (tray) return tray;
        const image = nativeImage.createFromPath(iconPath);
        tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image);
        tray.setToolTip(title);
        tray.setContextMenu(
            Menu.buildFromTemplate([
                { label: '显示主界面', click: showFromTray },
                { type: 'separator' },
                { label: '退出', click: onQuit }
            ])
        );
        tray.on('click', showFromTray);
        return tray;
    };

    const hideToTray = () => {
        ensureTray();
        const win = getWindow();
        if (win && !win.isDestroyed()) win.hide();
    };

    const destroy = () => {
        if (tray) {
            tray.destroy();
            tray = null;
        }
    };

    return { ensureTray, showFromTray, hideToTray, destroy };
}

module.exports = { createTrayController };

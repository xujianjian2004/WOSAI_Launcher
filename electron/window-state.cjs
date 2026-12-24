'use strict';

/**
 * Window cosmetic state persisted in <launcherDir>/.launcher/window.json:
 * background colour (painted before renderer tokens load) and remembered
 * close behaviour. A development checkout keeps no runtime state of its own,
 * so writes only happen from a packaged build; in-memory values still work for
 * the current session.
 */
const fs = require('fs');
const path = require('path');

function createWindowState({ filePath, isPackaged, nativeTheme }) {
    let lastBackground = null;

    const readWindowConfig = () => {
        try {
            return JSON.parse(fs.readFileSync(filePath(), 'utf8')) || {};
        } catch (_error) {
            return {};
        }
    };

    const updateWindowConfig = (patch) => {
        if (!isPackaged()) return;
        try {
            const file = filePath();
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, JSON.stringify({ ...readWindowConfig(), ...patch }) + '\n', 'utf8');
        } catch (_error) {
            /* cosmetic only: a read-only directory still runs */
        }
    };

    const readWindowBackground = () => {
        const saved = readWindowConfig().background;
        if (/^#[0-9a-f]{6}$/i.test(saved)) return saved;
        return nativeTheme.shouldUseDarkColors ? '#0a0e1a' : '#f2f2f2';
    };

    const rememberWindowBackground = (background) => {
        if (background === lastBackground) return;
        lastBackground = background;
        updateWindowConfig({ background });
    };

    return { readWindowConfig, updateWindowConfig, readWindowBackground, rememberWindowBackground };
}

module.exports = { createWindowState };

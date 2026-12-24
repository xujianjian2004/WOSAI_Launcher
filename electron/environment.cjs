'use strict';

/**
 * ComfyUI environment detection.
 *
 * Supports two directory layouts:
 *   Portable:  ComfyUI_windows_portable/{ComfyUI, python_embeded, git}
 *   Desktop:   ComfyUI-Installs/ComfyUI/{ComfyUI, standalone-env, .launcher, logs}
 *
 * The Desktop layout keeps its dependencies in ComfyUI/.venv (created from
 * standalone-env by uv), and does not bundle a git runtime, so paths have to
 * be resolved differently from the portable package.
 */

const path = require('path');

const LAYOUT = Object.freeze({
    DESKTOP: 'desktop',
    PORTABLE: 'portable',
    HUISHI: 'huishi',
    UNKNOWN: 'unknown'
});

function isDir(fs, target) {
    try {
        return Boolean(target) && fs.statSync(target).isDirectory();
    } catch (_error) {
        return false;
    }
}

function isFile(fs, target) {
    try {
        return Boolean(target) && fs.statSync(target).isFile();
    } catch (_error) {
        return false;
    }
}

/**
 * True when `root` is the install root (the directory that *contains*
 * the ComfyUI source directory), not the source directory itself.
 */
function looksLikeComfyRoot(root, fs) {
    if (!isDir(fs, root)) return false;
    if (isFile(fs, path.join(root, 'ComfyUI', 'main.py'))) return true;
    return isFile(fs, path.join(root, 'main.py')) && isFile(fs, path.join(root, 'nodes.py'));
}

/**
 * Users sometimes select the ComfyUI source folder instead of the install
 * root. Normalize that case to the parent install root when possible.
 */
function normalizeRoot(candidate, fs) {
    if (isFile(fs, path.join(candidate, 'main.py')) && isFile(fs, path.join(candidate, 'nodes.py'))) {
        const parent = path.dirname(candidate);
        if (looksLikeComfyRoot(parent, fs)) return parent;
    }
    return candidate;
}

/**
 * Resolve the ComfyUI install root.
 *
 * Order:
 *   1. Explicit setting (`comfyDir`) when it points at a usable directory.
 *   2. Launcher directory.
 *   3. Parent of the launcher directory (classic launcher/ subfolder).
 *
 * Checking the launcher directory before the parent matters for Desktop
 * installs: the install root itself is commonly named "ComfyUI", so the
 * parent of an exe placed in that root also appears to contain a "ComfyUI"
 * folder, but it is not a valid ComfyUI root.
 */
function resolveComfyDir(launcherDir, configuredDir, fs) {
    if (configuredDir) {
        const candidate = path.resolve(configuredDir);
        if (isDir(fs, candidate)) {
            if (looksLikeComfyRoot(candidate, fs)) return normalizeRoot(candidate, fs);
            if (isDir(fs, path.join(candidate, 'ComfyUI'))) return candidate;
        }
    }

    const current = normalizeRoot(path.resolve(launcherDir), fs);
    if (looksLikeComfyRoot(current, fs)) return current;

    const parent = normalizeRoot(path.dirname(path.resolve(launcherDir)), fs);
    if (looksLikeComfyRoot(parent, fs)) return parent;

    // Legacy fallback used by the original launcher when detection failed.
    return path.dirname(path.resolve(launcherDir));
}

function detectLayout(comfyDir, fs) {
    if (!isDir(fs, comfyDir)) return LAYOUT.UNKNOWN;
    const source = path.join(comfyDir, 'ComfyUI');
    if (!isDir(fs, source)) return LAYOUT.UNKNOWN;
    if (
        isDir(fs, path.join(comfyDir, 'standalone-env')) ||
        isFile(fs, path.join(source, '.comfy_environment'))
    ) {
        return LAYOUT.DESKTOP;
    }
    if (isDir(fs, path.join(comfyDir, 'python_embeded'))) return LAYOUT.PORTABLE;
    // 秋枼 / 绘世启动器 ships a full CPython in `python/` plus `git/`.
    if (isFile(fs, path.join(comfyDir, 'python', 'python.exe'))) return LAYOUT.HUISHI;
    return LAYOUT.UNKNOWN;
}

/**
 * Resolve the Python interpreter used to run ComfyUI and install nodes.
 *
 * For Desktop installs the virtualenv interpreter is preferred because it is
 * the one with ComfyUI's dependencies installed. standalone-env/python.exe is
 * only a reasonable fallback when the virtualenv has not been created yet.
 */
function resolvePython(comfyDir, settings = {}, fs) {
    const custom = typeof settings.pythonPath === 'string' ? settings.pythonPath.trim() : '';
    if (custom) {
        return {
            executable: custom,
            source: 'custom',
            pythonHome: '',
            venv: ''
        };
    }

    const layout = detectLayout(comfyDir, fs);
    const source = path.join(comfyDir, 'ComfyUI');

    if (layout === LAYOUT.DESKTOP) {
        const venvDir = path.join(source, '.venv');
        const venvPython = path.join(venvDir, 'Scripts', 'python.exe');
        if (isFile(fs, venvPython)) {
            return { executable: venvPython, source: 'desktop-venv', pythonHome: '', venv: venvDir };
        }
        const standalonePython = path.join(comfyDir, 'standalone-env', 'python.exe');
        if (isFile(fs, standalonePython)) {
            return { executable: standalonePython, source: 'desktop-standalone', pythonHome: '', venv: '' };
        }
    }

    const portablePython = path.join(comfyDir, 'python_embeded', 'python.exe');
    if (isFile(fs, portablePython)) {
        return {
            executable: portablePython,
            source: 'portable',
            pythonHome: path.join(comfyDir, 'python_embeded'),
            venv: ''
        };
    }

    // 秋枼 / 绘世启动器 keeps a standard CPython install (with Lib/) in python/,
    // so it must not inherit a PYTHONHOME the way the embedded build does.
    const huishiPython = path.join(comfyDir, 'python', 'python.exe');
    if (isFile(fs, huishiPython)) {
        return { executable: huishiPython, source: 'huishi', pythonHome: '', venv: '' };
    }

    return {
        executable: portablePython,
        source: 'default',
        pythonHome: '',
        venv: ''
    };
}

function findOnPath(fileName, fs, env) {
    const pathValue = (env && (env.PATH || env.Path)) || '';
    for (const entry of pathValue.split(path.delimiter)) {
        if (!entry) continue;
        const candidate = path.join(entry, fileName);
        if (isFile(fs, candidate)) return candidate;
    }
    return '';
}

/**
 * Resolve git. Desktop installs have no bundled git/cmd/git.exe, so fall
 * back to a git.exe found on PATH (for example C:\Program Files\Git\cmd).
 */
function resolveGit(comfyDir, settings = {}, fs, env = process.env) {
    const custom = typeof settings.gitPath === 'string' ? settings.gitPath.trim() : '';
    if (custom) return { executable: custom, source: 'custom' };

    const portableGit = path.join(comfyDir, 'git', 'cmd', 'git.exe');
    if (isFile(fs, portableGit)) return { executable: portableGit, source: 'portable' };

    const systemGit = findOnPath('git.exe', fs, env);
    if (systemGit) return { executable: systemGit, source: 'system' };

    return { executable: '', source: 'missing' };
}

function describe(comfyDir, settings = {}, fs, env = process.env) {
    return {
        comfyDir,
        layout: detectLayout(comfyDir, fs),
        python: resolvePython(comfyDir, settings, fs),
        git: resolveGit(comfyDir, settings, fs, env)
    };
}

module.exports = {
    LAYOUT,
    isDir,
    isFile,
    looksLikeComfyRoot,
    normalizeRoot,
    resolveComfyDir,
    detectLayout,
    resolvePython,
    resolveGit,
    describe
};

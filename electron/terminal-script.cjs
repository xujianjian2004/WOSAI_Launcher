'use strict';

/**
 * Build the batch file that the "Open Terminal" action runs. The script
 * activates the detected ComfyUI environment, adds git and mirror env vars,
 * then drops the user into cmd.exe in the ComfyUI directory.
 *
 * Kept as a pure string builder so the cmd-safe escaping (the security
 * boundary) is unit-testable without spawning a terminal.
 */
const path = require('path');
const environment = require('./environment.cjs');
const { cmdSafe, safeDirBatchLines } = require('./git-safe-dir.cjs');

function buildTerminalScript({ comfyDir, envInfo, settings }) {
    let script = '@echo off\n';
    // Use UTF-8 in the terminal so output from pip/git/Python is readable.
    script += `chcp 65001 >nul\n`;
    script += `title ComfyUI Terminal\n`;

    // CRITICAL: Disable Conda completely, clear any inherited PYTHONHOME
    script += `set "CONDA_SHLVL="\n`;
    script += `set "CONDA_PROMPT_MODIFIER="\n`;
    script += `set "CONDA_EXE="\n`;
    script += `set "CONDA_PREFIX="\n`;
    script += `set "CONDA_PYTHON_EXE="\n`;
    script += `set "CONDA_DEFAULT_ENV="\n`;
    script += `set "PYTHONHOME="\n`;

    const python = envInfo.python;
    const batComfyDir = cmdSafe(comfyDir);
    if (envInfo.layout === environment.LAYOUT.DESKTOP) {
        // ComfyUI Desktop: activate the uv-created venv, with standalone-env
        // available on PATH for uv/other tools. No PYTHONHOME here.
        const venvScripts = python.venv ? cmdSafe(path.join(python.venv, 'Scripts')) : '';
        const standaloneDir = cmdSafe(path.join(comfyDir, 'standalone-env'));
        // Keep the inherited PATH so tools on it (sox, ffmpeg, git, ...) still work.
        script += `set "PATH=${venvScripts ? venvScripts + ';' : ''}${standaloneDir};%PATH%"\n`;
        if (python.venv) {
            script += `set "VIRTUAL_ENV=${cmdSafe(python.venv)}"\n`;
            script += `call "${cmdSafe(path.join(python.venv, 'Scripts', 'activate.bat'))}"\n`;
        }
        script += `echo ========================================\n`;
        script += `echo ComfyUI Desktop Environment Activated\n`;
        script += `echo ========================================\n`;
        script += `echo Python: ${cmdSafe(python.executable)}\n`;
    } else {
        // Portable package or custom interpreter
        const pythonDir = cmdSafe(path.dirname(python.executable));
        if (python.pythonHome) {
            script += `set "PYTHONHOME=${cmdSafe(python.pythonHome)}"\n`;
        }
        script += `set "PATH=${pythonDir};${pythonDir}\\Scripts;${pythonDir}\\Library\\bin;%PATH%"\n`;

        script += `echo ========================================\n`;
        script += `echo ComfyUI ${python.source === 'custom' ? 'Custom' : 'Portable'} Environment Activated\n`;
        script += `echo ========================================\n`;
        script += `echo Python: ${cmdSafe(python.executable)}\n`;
    }

    // Set up Git (bundled git, system git on PATH, or an explicit override)
    if (envInfo.git.executable) {
        const gitDir = cmdSafe(path.dirname(envInfo.git.executable));
        script += `set "PATH=%PATH%;${gitDir}"\n`;
        script += `echo Git: ${cmdSafe(envInfo.git.executable)}\n`;
    } else {
        script += `echo Warning: git.exe was not found. Version management will not work.\n`;
    }

    // Same pack-scoped safe.directory allowance as the launch env, so the user's
    // own git commands in this terminal survive zip-extracted SIDs.
    for (const line of safeDirBatchLines(comfyDir)) {
        script += `${line}\n`;
    }

    // Inject Network Mirrors
    const pypiUrl = settings.pypiMirrorUrl || 'https://pypi.tuna.tsinghua.edu.cn/simple';
    if (settings.usePypiMirror) {
        script += `set "PIP_INDEX_URL=${cmdSafe(pypiUrl)}"\n`;
        script += `echo [Env] PIP Mirror Activated: ${cmdSafe(pypiUrl)}\n`;
    }
    const hfUrl = settings.hfMirrorUrl || 'https://hf-mirror.com';
    if (settings.useHfMirror) {
        script += `set "HF_ENDPOINT=${cmdSafe(hfUrl)}"\n`;
        script += `echo [Env] HuggingFace Mirror Activated: ${cmdSafe(hfUrl)}\n`;
    }

    script += `echo ========================================\n`;
    script += `echo.\n`;

    // Change to ComfyUI directory
    script += `cd /d "${batComfyDir}"\n`;
    script += `echo Working Directory: %CD%\n`;
    script += `echo.\n`;

    // Verify environment
    script += `python --version\n`;
    script += `python -m pip --version\n`;
    script += `git --version\n`;
    script += `echo.\n`;

    // Create doskey alias for pip
    script += `echo Creating command aliases...\n`;
    script += `doskey pip=python -m pip $*\n`;
    script += `echo.\n`;
    script += `echo ========================================\n`;
    script += `echo IMPORTANT: Use these commands:\n`;
    script += `echo   - python       (works directly)\n`;
    script += `echo   - pip          (aliased to: python -m pip)\n`;
    script += `echo   - git          (works directly)\n`;
    script += `echo ========================================\n`;
    script += `echo.\n`;

    // Stay in cmd.exe (not PowerShell to avoid profile loading)
    script += `cmd /k\n`;
    return script;
}

module.exports = { buildTerminalScript };

'use strict';

/**
 * One-click bug report bundling (from ComfyUI-Mie-Package-Launcher
 * services/log_package_service.py).
 *
 * Collects the pieces a maintainer needs to diagnose a report — launcher
 * settings, detected environment, platform/hardware summary, render-guard state
 * and the tail of the ComfyUI log — into a single zip, so a user can attach one
 * file instead of screenshots.
 *
 * Sensitive-value policy: launcher-settings.json intentionally holds no secrets
 * (the security audit enforces an empty .env and no tokens), so it is included
 * verbatim. Nothing here reads credentials. The archive is built with the native
 * Windows Compress-Archive (the app is Windows-only), avoiding a new zip dependency.
 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { execFile } = require('child_process');

const TAIL_LINES = 800;

// Case-insensitive: secret keys may be spelled `password`, `Password`, `apiSecret`, etc.
const SECRET_KEYS = /^(githubToken|.*token|.*password|.*secret)$/i;

/**
 * Strip secrets from a settings object before it leaves the machine: tokens
 * and passwords never enter a report zip, and a proxy URL embedding
 * user:pass@host is dropped entirely.
 */
function sanitizeSettings(obj) {
    const out = {};
    for (const [k, v] of Object.entries(obj || {})) {
        if (SECRET_KEYS.test(k)) continue;
        if (k === 'proxyUrl' && typeof v === 'string' && /\/\/[^/@]*:.*@/.test(v)) continue; // strip user:pass@host
        out[k] = v;
    }
    return out;
}

async function readTail(file, lines = TAIL_LINES) {
    try {
        const text = await fs.promises.readFile(file, 'utf8');
        const all = text.split(/\r?\n/);
        return all.slice(-lines).join('\n');
    } catch (_error) {
        return '';
    }
}

async function collectFile(target, content) {
    try {
        await fs.promises.writeFile(target, content, 'utf8');
        return true;
    } catch (_e) {
        return false;
    }
}

/** Synchronous, non-fatal platform summary — safe even on a locked-down machine. */
function platformInfo() {
    let cpus = [];
    try {
        cpus = os.cpus().map((c) => c.model);
    } catch (_e) {}
    return {
        platform: process.platform,
        release: os.release(),
        arch: process.arch,
        cpus: [...new Set(cpus)],
        cpuCount: cpus.length,
        totalMemGB: +(os.totalmem() / 1073741824).toFixed(1),
        freeMemGB: +(os.freemem() / 1073741824).toFixed(1),
        node: process.version,
        electron: (() => {
            try {
                return require('electron').app.getVersion();
            } catch (_e) {
                return '';
            }
        })()
    };
}

function runCapture(exe, args, cwd) {
    return new Promise((resolve) => {
        execFile(exe, args, { cwd, timeout: 8000, windowsHide: true }, (error, stdout) => {
            resolve(error ? '' : String(stdout || '').trim());
        });
    });
}

/**
 * Build the report zip. `opts` supplies context from the IPC layer (which owns
 * the resolved paths) so this module stays free of Electron wiring.
 *
 * `consoleLog` is the launcher's live console buffer (the same text the "导出文本
 * 日志" writes). It is included as `console-output.txt` so a bug report carries
 * exactly what the user was looking at, even for sessions whose log never reached
 * the on-disk ComfyUI log. `zipPath` is the final destination chosen via the
 * save dialog, so the report shares one output flow with the plain-log export.
 */
async function buildLogPackage({
    launcherDir,
    settingsPath,
    settings,
    envInfo,
    renderState,
    stallProbe,
    stallLogPath,
    consoleLog,
    comfySourceDir,
    gitExe,
    zipPath
}) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const stage = path.join(os.tmpdir(), `wosai-report-${stamp}`);
    await fs.promises.mkdir(stage, { recursive: true });

    // 1) launcher settings — but NEVER verbatim: the persisted settings file can
    // contain githubToken and a proxyUrl with embedded user:pass credentials. A
    // feedback zip is uploaded to a public channel, so strip every secret field
    // before it leaves the machine.
    const sanitize = sanitizeSettings;
    try {
        let raw = {};
        if (settingsPath) {
            try {
                raw = JSON.parse(await fs.promises.readFile(settingsPath, 'utf8'));
            } catch (_e) {
                raw = settings || {};
            }
        } else if (settings) raw = settings;
        await collectFile(path.join(stage, 'launcher-settings.json'), JSON.stringify(sanitize(raw), null, 2));
    } catch (_e) {
        await collectFile(
            path.join(stage, 'launcher-settings.json'),
            JSON.stringify(sanitize(settings || {}), null, 2)
        );
    }

    // 2) environment + platform summary
    const summary = {
        at: new Date().toISOString(),
        platform: platformInfo(),
        environment: envInfo || null,
        renderGuard: renderState || null,
        stallProbe: stallProbe || null,
        settings: settings
            ? {
                  comfyDir: settings.comfyDir,
                  pythonPath: settings.pythonPath,
                  gitPath: settings.gitPath,
                  customArgs: settings.customArgs,
                  useGithubMirror: settings.useGithubMirror,
                  usePypiMirror: settings.usePypiMirror,
                  useHfMirror: settings.useHfMirror,
                  useProxy: settings.useProxy,
                  hasModelLibraries: Array.isArray(settings.modelLibraries)
                      ? settings.modelLibraries.length
                      : 0
              }
            : null
    };
    await collectFile(path.join(stage, 'diagnostics.json'), JSON.stringify(summary, null, 2));

    // 3) core git state (head + branch), best-effort
    if (gitExe && comfySourceDir) {
        const head = await runCapture(gitExe, ['-C', comfySourceDir, 'rev-parse', '--short', 'HEAD']);
        const branch = await runCapture(gitExe, ['-C', comfySourceDir, 'rev-parse', '--abbrev-ref', 'HEAD']);
        if (head || branch)
            await collectFile(path.join(stage, 'comfyui-git.txt'), `head=${head}\nbranch=${branch}\n`);
    }

    // 4) the launcher's live console buffer — what the user actually saw.
    if (consoleLog && consoleLog.trim()) {
        await collectFile(path.join(stage, 'console-output.txt'), consoleLog);
    }

    // 5) recent ComfyUI log tail (ComfyUI writes to its own log in some layouts)
    const fileExists = async (f) => {
        try {
            await fs.promises.access(f);
            return true;
        } catch (_e) {
            return false;
        }
    };
    if (stallLogPath && (await fileExists(stallLogPath))) {
        await collectFile(path.join(stage, 'stall_probe.log'), await readTail(stallLogPath, 200));
    }
    // 5b) captured main-process console (the portable build has no visible one)
    if (launcherDir) {
        const sinkLog = path.join(launcherDir, '.launcher', 'launcher.log');
        if (await fileExists(sinkLog)) {
            await collectFile(path.join(stage, 'launcher.log'), await readTail(sinkLog, 400));
        }
        // 5c) the tee'd ComfyUI session log (authoritative since the launcher
        // writes it itself — an early crash no longer eats its own evidence).
        const teeLog = path.join(launcherDir, '.launcher', 'comfyui.log');
        if (await fileExists(teeLog)) {
            await collectFile(path.join(stage, 'comfyui-session.log'), await readTail(teeLog, 800));
        }
        const teePrev = `${teeLog}.1`;
        if (await fileExists(teePrev)) {
            await collectFile(path.join(stage, 'comfyui-session-prev.log'), await readTail(teePrev, 400));
        }
        const pidfile = path.join(launcherDir, '.launcher', 'comfyui.pid');
        if (await fileExists(pidfile)) {
            await collectFile(
                path.join(stage, 'comfyui-pidfile.json'),
                await fs.promises.readFile(pidfile, 'utf8')
            );
        }
    }
    for (const candidate of [
        'ComfyUI/output.log',
        'ComfyUI/comfyui.log',
        'logs/comfyui.log',
        'comfyui.log'
    ]) {
        const logPath = path.join(path.dirname(comfySourceDir || ''), candidate);
        if (await fileExists(logPath)) {
            await collectFile(path.join(stage, 'comfyui-log-tail.txt'), await readTail(logPath));
            break;
        }
    }

    // 6) zip via native Compress-Archive; fall back to leaving the staged dir and
    //    reporting it if PowerShell is unavailable.
    try {
        await fs.promises.mkdir(path.dirname(zipPath), { recursive: true });
    } catch (error) {
        console.warn('[Report] zip directory creation failed:', error.message);
    }
    const ok = await compressWithPowerShell(stage, zipPath);
    try {
        await fs.promises.rm(stage, { recursive: true, force: true });
    } catch (_e) {}
    if (!ok)
        return {
            ok: false,
            code: 'ZIP_FAILED',
            message: '无法创建压缩包（Compress-Archive 调用失败）',
            zipPath: ''
        };
    return { ok: true, zipPath };
}

async function compressWithPowerShell(sourceDir, zipPath) {
    // Pass paths via environment, never interpolated into the script text: a
    // path containing a double quote would otherwise break out of the "..."
    // literal (PowerShell does not treat \" as an escape) and run arbitrary
    // commands. Join-Path + $env: keeps the values as opaque data.
    const script =
        `$ErrorActionPreference='Stop';` +
        `Compress-Archive -Path (Join-Path $env:WOSAI_SRC '*') -DestinationPath $env:WOSAI_DST -Force`;
    // Remove any stale zip first: the success check below must not pass on a
    // pre-existing file when Compress-Archive actually failed.
    try {
        await fs.promises.rm(zipPath, { force: true });
    } catch (_e) {}
    return new Promise((resolve) => {
        const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
            windowsHide: true,
            env: { ...process.env, WOSAI_SRC: sourceDir, WOSAI_DST: zipPath }
        });
        child.stderr.resume(); // drain so the child never blocks on a full pipe
        child.on('error', () => resolve(false));
        child.on('close', (code) => resolve(code === 0 && fs.existsSync(zipPath)));
    });
}

module.exports = { buildLogPackage, platformInfo, collectFile, sanitizeSettings };

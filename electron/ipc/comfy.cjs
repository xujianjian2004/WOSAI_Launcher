'use strict';

// ComfyUI process control, git commands and the terminal, split out of main.cjs.
const path = require('path');
const { spawn } = require('child_process');
const environment = require('../environment.cjs');
const { createLineDecoder } = require('../encoding.cjs');
const registerComfyUtilsIpc = require('./comfy-utils.cjs');
const { buildLaunchPlan } = require('../comfy-launch.cjs');
const { startReadyProbe } = require('../comfy-probe.cjs');
const { terminateComfyProcess, killChildForQuit } = require('../comfy-stop.cjs');

let comfyProcess = null;
// Single-flight guard for start-comfy. The handler awaits async checks before
// it spawns; without this a second IPC (double-click / shortcut + button) can
// pass the `comfyProcess` null-check while the first is still awaiting, then
// both spawn — the second overwrites the global and orphans the first child.
let starting = false;
// True while the user/launcher asked this child to stop: a forced kill exits with
// a non-zero code and must be reported as 'stopped', not 'crashed'. Reset on close
// and on each fresh spawn; deliberately NOT cleared on stop success before close.
let intentionalStop = false;
// The port this session actually listens on (0 = not running). The launch
// probe may step away from a busy 8188; every later consumer (hardware
// panel, port strip, object_info) must follow the real one, not customArgs.
let runtimePort = 0;
let deps = null;
// A ComfyUI we did NOT spawn (survivor of an older session, or started by
// hand) that passed the identity gate and was adopted. Killed only through
// the verified-pid stop path, never by stopForQuit.
let adoptedPid = 0;
let comfyLog = null; // comfy-log-writer instance for the live session
let readyProbe = null; // { stop } for the HTTP readiness poller
let lastPidfile = ''; // absolute path actually written this session
// Startup-only log deduplication (ComfyUI prints VRAM info twice during boot).
// Bounded and disabled once the server reports ready so a long-running session
// neither grows this Set without limit nor swallows legitimate repeated output.
const MAX_STARTUP_DEDUP = 2000;
let sessionDedup = null;

function runningNow() {
    return Boolean(comfyProcess) || adoptedPid > 0;
}

function pidfileFor(dir) {
    return require('../comfy-identity.cjs').pidfilePath(dir);
}

/**
 * Adopt a verified external ComfyUI into this session's state. Returns true
 * when the caller (start-comfy / boot probe) should treat ComfyUI as running.
 */
async function discoverAndAdopt(comfyDir, effectiveSettings) {
    const identity = require('../comfy-identity.cjs');
    const portService = require('../port-service.cjs');
    const found = await identity
        .discoverRunning({
            comfyDir,
            launcherDir: deps && deps.getLauncherDir ? deps.getLauncherDir() : '',
            preferredPort: portService.resolvePort(effectiveSettings && effectiveSettings.customArgs),
            span: 0,
            listOwners: portService.listOwners,
            selfPids: []
        })
        .catch(() => null);
    if (!found) return false;
    adoptedPid = found.pid;
    runtimePort = found.port || runtimePort;
    deps.sendLog(
        `检测到已在运行的 ComfyUI（PID ${found.pid}${found.port ? `，端口 ${found.port}` : ''}，来源：${found.via === 'pidfile' ? '上次会话' : '端口扫描'}），已接管而非重复启动`,
        'system'
    );
    deps.sendStatus('running', { adopted: true, pid: found.pid, port: found.port });
    return true;
}

/**
 * HTTP readiness replaces the old banner-text trigger: "To see the GUI go to"
 * can be printed by an instance that dies on bind, while GET /system_stats
 * 200 + the listener being OUR pid is the real contract.
 */
function beginReadyProbe({ port, pid, comfyDir }) {
    if (readyProbe) readyProbe.stop();
    readyProbe = startReadyProbe({
        port,
        pid,
        comfyDir,
        isCurrentPid: (currentPid) => Boolean(comfyProcess) && comfyProcess.pid === currentPid,
        sendLog: (message, type) => deps && deps.sendLog(message, type),
        sendStatus: sendStatusSafe
    });
}

function sendStatusSafe(status, detail) {
    if (status === 'running' && sessionDedup) {
        sessionDedup.active = false;
        sessionDedup.seen.clear();
    }
    try {
        deps && deps.sendStatus(status, detail);
    } catch (_e) {
        /* window gone */
    }
}

/** Release everything the live session owns. Idempotent. */
function teardownSession(killPidfileFor) {
    sessionDedup = null;
    if (readyProbe) {
        readyProbe.stop();
        readyProbe = null;
    }
    if (comfyLog) {
        comfyLog.close();
        comfyLog = null;
    }
    if (killPidfileFor) {
        const identity = require('../comfy-identity.cjs');
        const dir = deps && deps.getLauncherDir ? deps.getLauncherDir() : '';
        if (dir) identity.clearPidfile(pidfileFor(dir), killPidfileFor);
    }
}

function registerComfyIpc(ctx) {
    deps = ctx;
    const { ipcMain } = require('electron');
    const { sendLog, sendStatus, mergeWithSavedSettings, getComfyDir, describeEnvironment, wosaiService } =
        ctx;

    // IPC Handlers

    // Start ComfyUI
    ipcMain.handle('start-comfy', async (event, settings, mode) => {
        const runMode = String(mode || 'gpu').toLowerCase();
        // Synchronous fast paths run before claiming the single-flight lock so an
        // already-running instance returns immediately and never races a spawn.
        if (comfyProcess) {
            sendLog('ComfyUI 已在运行中', 'error');
            return;
        }
        if (adoptedPid) {
            if (require('../comfy-identity.cjs').pidAlive(adoptedPid)) {
                sendLog(`ComfyUI 已在运行中（已接管 PID ${adoptedPid}）`, 'error');
                return;
            }
            // The adopted process died since adoption — drop the stale state and
            // fall through to a normal launch.
            adoptedPid = 0;
            runtimePort = 0;
            teardownSession(0);
        }
        // Claim the lock synchronously, BEFORE the first await, so a concurrent
        // start-comfy (double-click / shortcut + button) cannot pass the checks
        // above and spawn a second orphaned child.
        if (starting) {
            sendLog('ComfyUI 正在启动中，请稍候', 'error');
            return;
        }
        starting = true;

        try {
            if (await wosaiService.isInstalling()) {
                throw new Error('WOSAI-ComfyUI 正在安装或更新，请等待完成后再启动 ComfyUI。');
            }
            const effectiveSettings = mergeWithSavedSettings(settings);
            const comfyDir = getComfyDir(effectiveSettings);
            // A snapshot restore rewrites the working tree and pip set; booting
            // ComfyUI into the middle of one yields a corrupt first run (Kano
            // gates launch with the same idle assert).
            require('../env-snapshot.cjs').assertIdle(comfyDir);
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

            const layoutName =
                envInfo.layout === environment.LAYOUT.DESKTOP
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

            // Adoption gate: a ComfyUI of THIS pack may already be listening —
            // survivor of a crashed launcher session, or started from a terminal.
            // Track it (only after its real command line was verified) instead of
            // failing the launch with a bare "port busy".
            if (!comfyProcess && !adoptedPid) {
                const found = await discoverAndAdopt(comfyDir, effectiveSettings);
                if (found) return;
            }

            sendLog(`正在启动 ComfyUI (${runMode.toUpperCase()} 模式)...`, 'system');
            sendLog(`工作目录: ${comfyDir}`, 'info');

            const plan = await buildLaunchPlan({
                settings: effectiveSettings,
                comfyDir,
                envInfo,
                runMode,
                sendLog
            });
            const args = plan.args;
            const typeEnv = plan.env;
            runtimePort = plan.port;
            sendLog(`完整命令: ${pythonPath} ${args.join(' ')}`, 'info');

            // Spawn Python directly with UTF-8 encoding environment
            intentionalStop = false;
            sessionDedup = { seen: new Set(), active: true };
            comfyProcess = spawn(pythonPath, args, {
                cwd: comfyDir,
                stdio: ['ignore', 'pipe', 'pipe'],
                env: typeEnv
            });
            // Bind the lifecycle callbacks to THIS child. `comfyProcess` is a module
            // global that stop-comfy / the error path null out before a killed
            // child's async 'close' event fires; reading `comfyProcess.pid` there
            // would throw a TypeError inside the handler (uncaught → main crash).
            const child = comfyProcess;

            // Durable session state (identity module owns the shapes):
            //  - pidfile so a launcher restart can adopt instead of colliding;
            //  - comfyui.log so an early crash still leaves evidence for the
            //    diagnostics zip. Both live under <launcherDir>/.launcher.
            const identity = require('../comfy-identity.cjs');
            const launcherDir = deps.getLauncherDir ? deps.getLauncherDir() : '';
            if (launcherDir) {
                const logFile = path.join(launcherDir, '.launcher', identity.COMFY_LOG_NAME);
                try {
                    comfyLog = require('../comfy-log-writer.cjs').createComfyLogWriter({ file: logFile });
                    comfyLog.writeLine(
                        `[launcher] spawn pid=${comfyProcess.pid} port=${runtimePort} python=${pythonPath}`
                    );
                } catch (_e) {
                    comfyLog = null;
                }
                lastPidfile = pidfileFor(launcherDir);
                identity.writePidfile(lastPidfile, {
                    pid: comfyProcess.pid,
                    port: runtimePort,
                    envId: effectiveSettings.activeEnvId || '',
                    logPath: comfyLog ? logFile : ''
                });
            }
            beginReadyProbe({ port: runtimePort, pid: comfyProcess.pid, comfyDir });

            // Startup-only deduplication: ComfyUI can print the same VRAM banner
            // twice while booting. Once /system_stats reports ready, send every
            // line verbatim so repeated runtime messages are never lost.
            const sendDedupedLog = (message, type) => {
                const dedup = sessionDedup;
                if (dedup && dedup.active) {
                    if (dedup.seen.has(message)) return;
                    if (dedup.seen.size >= MAX_STARTUP_DEDUP) dedup.active = false;
                    else dedup.seen.add(message);
                }
                sendLog(message, type);
            };

            // Decode lines as strict UTF-8 first and GBK as fallback, so messages
            // from external Windows commands (sox, ffmpeg, ...) are not garbled.
            const stdoutDecoder = createLineDecoder();
            const stderrDecoder = createLineDecoder();

            const emitLines = (lines, type) => {
                lines.forEach((line) => {
                    const message = line.trim();
                    if (!message) return;
                    // The banner only marks the moment the server announced itself;
                    // status flips to running on the verified HTTP probe (see
                    // beginReadyProbe), because an instance can print the banner and
                    // still die on bind.
                    if (message.includes('To see the GUI go to')) {
                        sendDedupedLog('（服务端已监听，等待 /system_stats 就绪确认…）', 'info');
                    }
                    if (comfyLog) comfyLog.writeLine(message);
                    sendDedupedLog(message, type);
                });
            };

            // Handle stdout
            child.stdout.on('data', (data) => emitLines(stdoutDecoder.push(data), 'info'));

            // Handle stderr (kept as 'info' to preserve session deduplication)
            child.stderr.on('data', (data) => emitLines(stderrDecoder.push(data), 'info'));

            // Handle process exit
            child.on('close', (code) => {
                emitLines(stdoutDecoder.flush(), 'info');
                emitLines(stderrDecoder.flush(), 'info');
                // A start that raced ahead after stop-comfy replaced this child:
                // never reset the new session's port/probe/log or report it stopped.
                if (comfyProcess !== child) {
                    sendLog(`ComfyUI 进程已退出，退出码: ${code}`, 'system');
                    return;
                }
                const userRequested = intentionalStop;
                intentionalStop = false;
                if (comfyLog) comfyLog.writeLine(`[launcher] process exited code=${code}`);
                const deadPid = child.pid;
                sendLog(`ComfyUI 进程已退出，退出码: ${code}`, 'system');
                comfyProcess = null;
                runtimePort = 0;
                teardownSession(deadPid);
                sendStatus(userRequested || code === 0 ? 'stopped' : 'crashed', { code });
            });

            // Handle process error
            child.on('error', (err) => {
                sendLog(`启动失败: ${err.message}`, 'error');
                if (comfyProcess !== child) return;
                comfyProcess = null;
                runtimePort = 0;
                teardownSession(0);
                sendStatus('stopped', { code: null });
            });

            sendStatus('starting');
        } catch (error) {
            sendLog(`启动出错: ${error.message}`, 'error');
            // If the failure happened after spawn (pidfile/probe setup), kill the
            // half-started process so it cannot linger as an orphan.
            const orphan = comfyProcess;
            comfyProcess = null;
            if (orphan) {
                try {
                    orphan.kill();
                } catch (_killError) {
                    /* already gone */
                }
            }
            runtimePort = 0;
            teardownSession(0);
            throw error;
        } finally {
            // Release the single-flight lock on every exit path so the next
            // start-comfy is allowed once this launch settled or failed.
            starting = false;
        }
    });

    // Stop ComfyUI
    ipcMain.handle('stop-comfy', async () => {
        // Resolve the target: our child first, then an adopted external PID,
        // then a fresh discovery (the UI may have adopted state lost).
        let pid = comfyProcess ? comfyProcess.pid : adoptedPid;
        if (!pid) {
            const effective = mergeWithSavedSettings({});
            const found = await discoverAndAdopt(getComfyDir(effective), effective);
            if (found) pid = adoptedPid;
        }
        if (!pid) {
            sendLog('ComfyUI 未在运行', 'error');
            return;
        }

        try {
            sendLog('正在停止 ComfyUI...', 'system');
            sendStatus('stopping');

            const identity = require('../comfy-identity.cjs');
            const comfyDirNow = getComfyDir(mergeWithSavedSettings({}));
            // Identity gate: never kill a PID we only BELIEVE is ComfyUI. A
            // recycled PID (or a misrecorded adoption) must not become collateral
            // damage. Our direct child passes implicitly — we spawned that exe.
            if (!comfyProcess) {
                const confirmed = await identity.verifyComfyPid(pid, comfyDirNow);
                if (!confirmed) {
                    sendLog(`PID ${pid} 已不是本包的 ComfyUI 进程，拒绝结束；已解除接管`, 'error');
                    adoptedPid = 0;
                    runtimePort = 0;
                    teardownSession(pid);
                    sendStatus('stopped', { code: null });
                    return;
                }
            }

            intentionalStop = true;
            await terminateComfyProcess({
                pid,
                isOwnChild: Boolean(comfyProcess),
                ownProcess: comfyProcess,
                comfyDir: comfyDirNow,
                identity,
                sendLog
            });

            comfyProcess = null;
            adoptedPid = 0;
            runtimePort = 0;
            teardownSession(pid);
            sendStatus('stopped', { code: null });
            sendLog('ComfyUI 已停止', 'system');
            sendLog('所有相关进程已清理', 'info');
        } catch (error) {
            intentionalStop = false;
            sendLog(`停止失败: ${error.message}`, 'error');
            const identity = require('../comfy-identity.cjs');
            const stillAlive =
                Boolean(pid) && (typeof identity.pidAlive !== 'function' ? true : identity.pidAlive(pid));
            if (!stillAlive) {
                // Process actually exited during the stop; align state with reality.
                if (comfyProcess && comfyProcess.pid === pid) comfyProcess = null;
                adoptedPid = 0;
                runtimePort = 0;
                teardownSession(pid);
                sendStatus('stopped', { code: null });
            } else if (comfyProcess && comfyProcess.pid === pid) {
                // Child is still alive: keep its handle, log writer and probe intact
                // and tell the UI it is running again rather than falsely STOPPED.
                sendStatus('running', { pid: comfyProcess.pid, port: runtimePort });
            } else if (adoptedPid === pid) {
                sendStatus('running', { adopted: true, pid, port: runtimePort });
            } else {
                sendStatus('stopped', { code: null });
            }
            throw error;
        }
    });

    registerComfyUtilsIpc(ctx);

    // Boot adoption: surface a ComfyUI that is already running (survivor of a
    // crashed launcher session, or started from a terminal) immediately, so the
    // dashboard is truthful before the first start click. Fire-and-forget: the
    // CIM/netstat scan must never delay window creation.
    setImmediate(() => {
        try {
            const effective = mergeWithSavedSettings({});
            discoverAndAdopt(getComfyDir(effective), effective).catch(() => {});
        } catch (_e) {
            /* adoption is opportunistic */
        }
    });
}

module.exports = registerComfyIpc;
module.exports.isRunning = () => runningNow();
module.exports.getRuntimePort = () => runtimePort;

/**
 * Stop the child before the launcher goes away. Windows keeps the python
 * process alive if only the shell is torn down, so the PID is killed directly
 * (never the tree: the browser must survive).
 */
module.exports.stopForQuit = async () => {
    if (!comfyProcess) return false;
    const child = comfyProcess;
    intentionalStop = true;
    comfyProcess = null;
    runtimePort = 0;
    // The child dies with us: seal the log and remove our pidfile so the next
    // session never adopts a dead PID. An ADOPTED (foreign) ComfyUI is left
    // running on purpose — we do not own what we did not start.
    teardownSession(child.pid);
    await killChildForQuit(child.pid);
    return true;
};

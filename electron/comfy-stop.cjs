'use strict';

/**
 * Terminate a ComfyUI process. Windows kills only the specific PID (the
 * browser must survive) through execFile with an integer PID — no shell — and
 * then sweeps same-pack stragglers through the identity gate. Unix gets
 * SIGTERM followed by SIGKILL after a short grace period.
 */
const { execFile } = require('child_process');

async function terminateComfyProcess({
    pid,
    isOwnChild,
    ownProcess,
    comfyDir,
    identity,
    sendLog,
    exitWaitMs = 2400
}) {
    if (process.platform === 'win32') {
        // Kill ONLY the specific python process, NOT the entire tree (the browser
        // must survive). execFile with an integer PID: no shell. windowsHide avoids
        // a console window flash; timeout prevents a hung taskkill from blocking forever.
        await new Promise((resolve) => {
            const safePid = Number.isInteger(pid) ? pid : 0;
            if (safePid <= 0) {
                resolve();
                return;
            }
            execFile(
                'taskkill',
                ['/pid', String(safePid), '/f'],
                { windowsHide: true, timeout: 10000 },
                (error, stdout) => {
                    if (error) console.error('Taskkill error:', error);
                    if (stdout) console.log('Taskkill output:', stdout);
                    resolve();
                }
            );
        });

        // Straggler sweep replaced: the old WINDOWTITLE filter matched nothing
        // for a detached python, and `wmic` is gone in Win11 24H2. Enumerate via
        // CIM and kill ONLY command lines that pass the identity gate for this pack.
        try {
            const killed = await identity.killStragglers({
                comfyDir,
                keepPid: pid,
                selfPids: []
            });
            if (killed.length) {
                sendLog(
                    `已清理 ${killed.length} 个同包残留 ComfyUI 进程（PID ${killed.join(', ')}）`,
                    'info'
                );
            }
        } catch (e) {
            console.error('Failed to cleanup stragglers:', e);
        }

        // taskkill 退出码本身不能说明目标已死（刚好先退出会返回 128，权限不足又没杀掉）。
        // 给内核回收句柄留出短暂窗口后复查 PID 是否仍存活：仍存活即停止失败并抛错，
        // 调用方据此保留子进程句柄和日志，绝不能误报“已停止”。
        if (pid && typeof identity.pidAlive === 'function') {
            const deadline = Date.now() + exitWaitMs;
            while (identity.pidAlive(pid)) {
                if (Date.now() >= deadline) {
                    throw new Error(`停止 ComfyUI 失败：进程 PID ${pid} 仍在运行`);
                }
                await new Promise((resolve) => setTimeout(resolve, 100));
            }
        }
        return;
    }

    // Unix: graceful first, force after a beat.
    try {
        if (isOwnChild && ownProcess) ownProcess.kill('SIGTERM');
        else process.kill(pid, 'SIGTERM');
        setTimeout(() => {
            try {
                process.kill(pid, 0);
                process.kill(pid, 'SIGKILL');
            } catch (e) {
                // Process already dead
            }
        }, 2000);
    } catch (e) {
        console.error('Failed to kill process:', e);
    }
}

/** Kill our direct child on launcher quit (never the tree). Returns a promise. */
async function killChildForQuit(pid) {
    try {
        if (process.platform === 'win32') {
            await new Promise((resolve) => {
                execFile(
                    'taskkill',
                    ['/F', '/PID', String(pid)],
                    { stdio: 'ignore', windowsHide: true, timeout: 10000 },
                    () => resolve()
                );
            });
        } else {
            process.kill(pid, 'SIGKILL');
        }
    } catch (_error) {
        /* the process already exited */
    }
}

module.exports = { terminateComfyProcess, killChildForQuit };

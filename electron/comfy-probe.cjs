'use strict';

/**
 * ComfyUI readiness probe: polls GET /system_stats until the server answers,
 * then confirms the listener is (or descends from) our spawned PID before
 * flipping status to running. Kept out of the IPC file so the timeout and
 * identity rules are self-contained.
 */
function startReadyProbe({ port, pid, comfyDir, isCurrentPid, sendLog, sendStatus }) {
    let stopped = false;
    let announced = false;
    let timer = null;
    const deadline = Date.now() + 240000; // torch imports can be slow; generous

    const tick = async () => {
        if (stopped) return;
        if (!isCurrentPid(pid)) return; // session replaced
        let up = false;
        try {
            const controller = new AbortController();
            const pollTimer = setTimeout(() => controller.abort(), 2500);
            const res = await fetch(`http://127.0.0.1:${port}/system_stats`, { signal: controller.signal });
            clearTimeout(pollTimer);
            up = res.status === 200;
        } catch (_e) {
            up = false;
        }
        if (up && !announced) {
            announced = true;
            // Listener identity: our python must be among the port owners. A foreign
            // owner answering on the port means the child died and someone else
            // grabbed it — warn but keep running status (the port check before spawn
            // made that window tiny; netstat failures must not block normal use).
            try {
                const portService = require('./port-service.cjs');
                const identity = require('./comfy-identity.cjs');
                const owners = await portService.listOwners(port);
                if (owners.length && !owners.some((o) => o.pid === pid)) {
                    // venv redirectors (uv's Scripts\python.exe) make the LISTENER a
                    // child of our PID. Only a foreign owner deserves the warning.
                    const rows = identity.parseProcessRows(await identity.listPythonProcesses(), {
                        comfyDir,
                        excludePids: []
                    });
                    if (!owners.some((o) => rows.some((r) => r.pid === o.pid))) {
                        sendLog(
                            `警告：端口 ${port} 的监听者既非本次进程（PID ${pid}）也非本包 ComfyUI`,
                            'error'
                        );
                    }
                }
            } catch (_e) {
                /* netstat unavailable — don't gate readiness on it */
            }
            try {
                sendStatus('running', { port, pid });
            } catch (_e) {
                /* window gone */
            }
            return;
        }
        if (Date.now() > deadline) {
            sendLog('就绪探测超时（4 分钟）：/system_stats 未应答，请查看日志排查', 'error');
            return;
        }
        timer = setTimeout(tick, 2000);
        if (timer && timer.unref) timer.unref();
    };
    timer = setTimeout(tick, 2000);
    if (timer && timer.unref) timer.unref();

    return {
        stop() {
            stopped = true;
            if (timer) clearTimeout(timer);
        }
    };
}

module.exports = { startReadyProbe };

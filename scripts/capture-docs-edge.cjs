'use strict';

/**
 * Edge-CDP fallback for capture-docs.
 *
 * The primary path (capture-docs.cjs) renders the built app inside an
 * offscreen Electron window. Some locked-down environments cannot start an
 * Electron GUI process at all; this driver reaches the same outcome with a
 * headless Edge: the same fixtures are injected as window.electronAPI before
 * the document runs, api.github.com is answered through CDP Fetch
 * interception, and screenshots come from Page.captureScreenshot.
 *
 *   node scripts/capture-docs-edge.cjs
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const sharp = require('sharp');
const { buildHandlers, RELEASES, COMMITS, output, delay } = require('./capture-docs.cjs');
const contract = require('../electron/ipc-contract.cjs');

const EDGE_CANDIDATES = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];
const CDP_PORT = 9347;
// A unique profile per run: a reused one accumulates Edge's built-in
// translate UI, whose floating button lands on top of every capture.
const PROFILE = path.join(os.tmpdir(), `wosai-docs-edge-${process.pid}-${Date.now()}`);

function findEdge() {
    for (const p of EDGE_CANDIDATES) if (fs.existsSync(p)) return p;
    throw new Error('msedge.exe not found');
}

class Cdp {
    constructor(url) {
        this.url = url;
        this.mid = 0;
        this.pending = new Map();
        this.handlers = new Map();
    }
    async connect() {
        this.ws = new globalThis.WebSocket(this.url);
        await new Promise((res, rej) => {
            this.ws.addEventListener('open', res);
            this.ws.addEventListener('error', rej);
        });
        this.ws.addEventListener('message', (ev) => {
            const m = JSON.parse(ev.data);
            if (m.id && this.pending.has(m.id)) {
                const p = this.pending.get(m.id);
                this.pending.delete(m.id);
                m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
            } else if (m.method && this.handlers.has(m.method)) {
                for (const fn of this.handlers.get(m.method)) fn(m.params);
            }
        });
    }
    send(method, params = {}) {
        return new Promise((resolve, reject) => {
            const id = ++this.mid;
            this.pending.set(id, { resolve, reject });
            this.ws.send(JSON.stringify({ id, method, params }));
            setTimeout(() => {
                if (this.pending.has(id)) {
                    this.pending.delete(id);
                    reject(new Error('CDP timeout: ' + method));
                }
            }, 20000);
        });
    }
    on(method, fn) {
        if (!this.handlers.has(method)) this.handlers.set(method, []);
        this.handlers.get(method).push(fn);
    }
}

// The in-page twin of preload.cjs: same method names, same shapes. Most
// fixtures are context-free and PRECOMPUTED (the page cannot see this file's
// closures), but argument-sensitive channels like git-command need a real
// router — a snapshot taken with no arguments returns empty and renders the
// version lists blank. The router is serialized as plain source.
function apiSource(handlers) {
    const results = {};
    for (const [channel, fn] of Object.entries(handlers)) {
        try {
            results[channel] = JSON.stringify(fn());
        } catch {
            results[channel] = '{"ok":false,"code":"CAPTURE_STUB"}';
        }
    }
    const routeSrc = `function gitRoute(cmd){ cmd=String(cmd||'');
    if(cmd.indexOf('--short')>=0) return '9acc82d';
    if(cmd==='rev-parse HEAD') return '9acc82de6b6fd5a9f128e066156227f709f28a42';
    if(cmd.indexOf('log -1')>=0) return '2026-10-02 09:14:22 +0800';
    if(cmd.indexOf('remote get-url')>=0) return 'https://github.com/comfyanonymous/ComfyUI';
    if(cmd.indexOf('abbrev-ref')>=0) return 'master';
    if(cmd.indexOf('log ')===0) return ${JSON.stringify(COMMITS.map(([h, s, d]) => `${h}|${s}|${d}`).join('\n'))};
    return ''; }`;
    const INVOKES = Object.entries(contract.INVOKE_METHODS).map(([method, channel]) =>
        channel === 'git-command'
            ? `${method}:function(){return Promise.resolve(gitRoute(arguments[0]))}`
            : `${method}:function(){return __wosaiCall(${JSON.stringify(channel)},Array.prototype.slice.call(arguments))}`
    );
    const EVENTS = Object.entries(contract.EVENTS)
        .filter(([name]) => !name.startsWith('_'))
        .map(([method]) => `${method}:function(){return function(){}}`);
    return `(function(){
    ${routeSrc}
    var R = ${JSON.stringify(results)};
    window.__wosaiCalls = [];
    window.__wosaiCall = function(channel, args){
      window.__wosaiCalls.push(channel);
      var raw = R[channel];
      return Promise.resolve(raw === undefined ? { ok: false, code: 'CAPTURE_STUB' } : JSON.parse(raw));
    };
    window.electronAPI = {
      ${INVOKES.join(',\n      ')},
      ${EVENTS.join(',\n      ')},
      onLog: function(cb){ window.__wosaiLog = cb; },
      removeLogListener: function(){ window.__wosaiLog = null; }
    };
    try { localStorage.setItem('launcher_theme_id', 'dusk'); } catch (e) {}
  })();`;
}

async function main() {
    fs.mkdirSync(output, { recursive: true });
    const handlers = buildHandlers();
    const source = apiSource(handlers);

    const alreadyUp = await (async () => {
        try {
            return !!(await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json());
        } catch {
            return false;
        }
    })();
    let proc = null;
    if (alreadyUp) {
        // Attach to an Edge the caller already started (sandboxed shells may not
        // be allowed to keep a spawned GUI process alive).
        console.log(`attaching to Edge on ${CDP_PORT}`);
    } else {
        const edge = findEdge();
        fs.mkdirSync(PROFILE, { recursive: true });
        proc = spawn(
            edge,
            [
                '--headless=new',
                `--remote-debugging-port=${CDP_PORT}`,
                `--user-data-dir=${PROFILE}`,
                '--no-first-run',
                '--disable-gpu',
                '--disable-extensions',
                '--disable-translate',
                '--lang=zh-CN',
                '--disable-features=msEdgeTranslate,TranslateUI',
                '--window-size=1280,960',
                'about:blank'
            ],
            { stdio: 'ignore', detached: false }
        );
    }
    const kill = () => {
        if (proc) {
            try {
                proc.kill('SIGKILL');
            } catch {
                /* gone */
            }
        }
    };
    process.on('exit', kill);

    // wait for the debugger endpoint
    let targets = null;
    for (let i = 0; i < 40 && !targets; i++) {
        await delay(500);
        try {
            targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json();
        } catch {
            /* not up yet */
        }
    }
    if (!targets) {
        kill();
        throw new Error('Edge debugger did not come up');
    }
    // Never reuse an existing tab (installed extensions create their own page
    // targets): open a dedicated one and attach to it.
    const page = await (
        await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: 'PUT' })
    ).json();
    const cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.connect();

    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    const pageErrors = [];
    cdp.on('Runtime.exceptionThrown', (p) =>
        pageErrors.push(
            JSON.stringify(
                p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || ''
            ).slice(0, 220)
        )
    );
    await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 960,
        deviceScaleFactor: 1,
        mobile: false
    });

    // GitHub API answers identical to the Electron session intercept. CORS
    // headers are mandatory here: unlike Electron's protocol.handle, a CDP
    // fulfillResponse goes through the browser's real network stack, and the
    // GitHub fetch sends custom headers — without ACAO the page rejects the
    // response and the stable list renders "fetch failed".
    cdp.on('Fetch.requestPaused', async (params) => {
        const url = new URL(params.request.url);
        if (params.request.method === 'OPTIONS') {
            await cdp
                .send('Fetch.fulfillRequest', {
                    requestId: params.requestId,
                    responseCode: 204,
                    responseHeaders: [
                        { name: 'Access-Control-Allow-Origin', value: '*' },
                        { name: 'Access-Control-Allow-Methods', value: 'GET, OPTIONS' },
                        { name: 'Access-Control-Allow-Headers', value: '*' },
                        { name: 'Access-Control-Max-Age', value: '86400' }
                    ],
                    body: ''
                })
                .catch(() => {});
            return;
        }
        const json = url.pathname.endsWith('/tags')
            ? RELEASES.map(([tag, sha]) => ({ name: tag, commit: { sha } }))
            : RELEASES.map(([tag, sha, published]) => ({
                  tag_name: tag,
                  name: `ComfyUI ${tag}`,
                  published_at: published,
                  target_commitish: sha
              }));
        await cdp
            .send('Fetch.fulfillRequest', {
                requestId: params.requestId,
                responseCode: 200,
                responseHeaders: [
                    { name: 'Content-Type', value: 'application/json' },
                    { name: 'Access-Control-Allow-Origin', value: '*' }
                ],
                body: Buffer.from(JSON.stringify(json)).toString('base64')
            })
            .catch(() => {
                /* already handled */
            });
    });
    // NOTE: Fetch.enable BEFORE the first navigation does not intercept the new
    // document's requests in headless Edge (measured: zero paused events). It
    // must be armed after the page has loaded, before any page action fetches.

    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source });
    let loaded = null;
    cdp.on('Page.loadEventFired', () => {
        loaded = true;
    });
    // Edge blocks file:// module scripts via CORS, so the build must be served
    // over http (vite preview / any static server). Override with WOSAI_SHOTS_URL.
    const appUrl = process.env.WOSAI_SHOTS_URL || 'http://127.0.0.1:4173/index.html';
    await cdp.send('Page.navigate', { url: appUrl });
    for (let i = 0; i < 40 && !loaded; i++) await delay(250);
    await delay(2500); // React bootstrap + first IPC round

    const evaluate = async (expression) => {
        const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails)
            throw new Error(
                'renderer eval: ' + (r.exceptionDetails.exception?.description || '').slice(0, 240)
            );
        return r.result.value;
    };

    const probe = await evaluate(
        `JSON.stringify({api: !!window.electronAPI, stored: localStorage.getItem('launcher_theme_id'), cls: document.documentElement.className})`
    );
    if (!probe.includes('"api":true') || !probe.includes('"stored":"dusk"'))
        throw new Error(`bootstrap not pinned: ${probe}`);
    console.log('bootstrap pinned:', probe);

    // Arm interception only now (after load) — see the note above. Also drop the
    // localStorage version cache first: githubService persists it per profile,
    // so a previous run's data would short-circuit refreshAll(false) and the
    // shot would capture stale (or real-network) rows instead of the fixtures.
    await evaluate(
        `Object.keys(localStorage).filter(k => k.startsWith('comfyui_versions_')).forEach(k => localStorage.removeItem(k)); 1`
    );
    await cdp.send('Fetch.enable', {
        patterns: [{ urlPattern: 'https://api.github.com/*', requestStage: 'Request' }]
    });

    const click = async (label) => {
        // Poll, not a single probe: pages like 设置 render their tab rail only after
        // several async IPC round-trips, and a fixed 800ms wait raced that on a
        // loaded machine (measured: 通用 missing once, present 2.5s in).
        const deadline = Date.now() + 6000;
        let ok = false;
        while (!ok && Date.now() < deadline) {
            ok = await evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)});
        if (!button) return false;
        button.click();
        return true;
      })()`);
            if (!ok) await delay(400);
        }
        if (!ok) {
            const labels = await evaluate(
                `[...document.querySelectorAll('button')].map(b => b.textContent.trim()).filter(Boolean).join(' | ')`
            );
            throw new Error(
                `item missing: ${label}\nbuttons: ${labels}\npage errors: ${pageErrors.slice(0, 4).join(' || ') || '(none)'}`
            );
        }
        await delay(800);
    };
    const shoot = async (name) => {
        await delay(450);
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        const webp = await sharp(Buffer.from(shot.data, 'base64')).webp({ quality: 90 }).toBuffer();
        await fs.writeFileSync(path.join(output, name), webp);
        console.log('captured', name);
    };

    await shoot('启动.webp');
    console.log(
        'state after first shot:',
        await evaluate(
            `JSON.stringify({url:location.href.slice(0,60), buttons:document.querySelectorAll('button').length, root:(document.getElementById('root')||{}).childElementCount, vis:document.visibilityState})`
        )
    );
    await click('控制台');
    await shoot('控制台.webp');
    await click('版本');
    await delay(1500);
    await shoot('稳定版本.webp');
    await click('开发版本');
    await shoot('开发版本.webp');
    await click('安全升级');
    await shoot('安全升级.webp');
    await click('插件');
    await shoot('插件.webp');
    await click('安装插件');
    await shoot('安装插件.webp');
    await click('资源');
    await shoot('资源.webp');
    await click('工作流');
    await shoot('工作流.webp');
    await click('维护');
    await click('环境');
    await shoot('维护.webp');
    await click('备份');
    await shoot('备份.webp');
    await click('模型库');
    await shoot('模型库.webp');
    await click('模型工具');
    await shoot('模型工具.webp');
    await click('整合包');
    await shoot('整合包.webp');
    await click('设置');
    await click('通用');
    await shoot('设置.webp');
    await click('环境');
    await shoot('设置_环境.webp');
    await click('外观');
    await shoot('主题.webp');
    await click('关于');
    await shoot('关于.webp');

    const stubMisses = await evaluate(
        `JSON.stringify([...new Set((window.__wosaiCalls||[]).filter(c=>window.__wosaiCalls.indexOf(c)>=0))].length)`
    );
    console.log('ipc calls served:', stubMisses);
    kill();
    process.off('exit', kill);
    process.exit(0);
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});

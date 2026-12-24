'use strict';

/**
 * Regenerate the screenshots in docs/images from the real renderer.
 *
 * The old images showed a two-year-old interface (a "PS plugin" sidebar item,
 * a tutorials page, a dark navy theme). They no longer match the product, so
 * they are replaced by captures of the current build.
 *
 * Everything the renderer asks the main process for is stubbed here, so the
 * run needs no ComfyUI install, no network and no GPU. Run it with:
 *
 *   node_modules/.bin/electron scripts/capture-docs.cjs
 *
 * The module also exports its fixtures and channel handlers, so
 * scripts/capture-docs-edge.cjs can replay the same capture against a
 * headless Chromium (Edge CDP) when an Electron GUI process cannot start.
 */
let electron = null;
try {
    electron = require('electron');
} catch {
    /* Edge fallback mode */
}
const { app, BrowserWindow, ipcMain } = electron || {};
const fs = require('fs/promises');
const path = require('path');
const sharp = require('sharp');

const root = path.resolve(__dirname, '..');
const buildDirectory = path.join(root, 'dist');
const output = path.join(root, 'docs', 'images');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A fixed set of releases and commits, so the captured version list is the
// same on every run instead of whatever GitHub happens to serve today.
const RELEASES = [
    ['v0.3.40', '9acc82de6b6fd5a9f128e066156227f709f28a42', '2026-10-02T09:14:22Z'],
    ['v0.3.39', '1b7c4d9e2f5a6038c7e1d4b9a2f6c8d0e3b5a71', '2026-09-18T11:02:10Z'],
    ['v0.3.38', '4d8e2c1a7b9f035e6c2a8d4f1b7e3c5a9d0f2b64', '2026-08-27T16:48:03Z'],
    ['v0.3.37', '7c5a3e9b1d4f8026a5c9e3b7d1f4a8c2e6b0d3f95', '2026-08-05T08:31:57Z'],
    ['v0.3.36', '2f9b6d4a8c1e7350b9d6f2a4c8e0b3d7a1f5c62', '2026-07-22T13:05:44Z']
];

const COMMITS = [
    [
        '9acc82de6b6fd5a9f128e066156227f709f28a42',
        'Add samplers for the new scheduler',
        '2026-10-02 09:14:22 +0800'
    ],
    [
        '1b7c4d9e2f5a6038c7e1d4b9a2f6c8d0e3b5a71',
        'Fix the image loader node for masked latents',
        '2026-09-28 21:40:11 +0800'
    ],
    [
        '4d8e2c1a7b9f035e6c2a8d4f1b7e3c5a9d0f2b64',
        'Cache the controlnet models between runs',
        '2026-09-21 18:22:03 +0800'
    ],
    [
        '7c5a3e9b1d4f8026a5c9e3b7d1f4a8c2e6b0d3f95',
        'Rework the checkpoint loader widgets',
        '2026-09-09 10:55:47 +0800'
    ],
    [
        '2f9b6d4a8c1e7350b9d6f2a4c8e0b3d7a1f5c62',
        'Support the new conditioning API',
        '2026-08-30 15:12:09 +0800'
    ],
    [
        '6a1d4e7c9b2f3058d7e1a4c6b9d2f0e8c3a7b5d1',
        'Reduce the memory use of the upscale node',
        '2026-08-19 09:30:41 +0800'
    ]
];

const SETTINGS = {
    comfyDir: '',
    pythonPath: '',
    gitPath: '',
    customArgs: '',
    useGitHubProxy: false,
    psPluginPath: '',
    useGithubMirror: false,
    githubMirrorUrl: 'https://ghproxy.net/',
    usePypiMirror: false,
    pypiMirrorUrl: 'https://pypi.tuna.tsinghua.edu.cn/simple',
    useHfMirror: false,
    hfMirrorUrl: 'https://hf-mirror.com'
};

const PACKAGES = [
    ['numpy', '2.1.2'],
    ['torch', '2.5.1+cu121'],
    ['torchvision', '0.20.1+cu121'],
    ['pillow', '11.0.0'],
    ['transformers', '4.47.1'],
    ['diffusers', '0.31.0'],
    ['accelerate', '1.2.1'],
    ['safetensors', '0.4.5'],
    ['einops', '0.8.0'],
    ['comfyui-frontend-package', '1.49.6'],
    ['opencv-python', '4.10.0.84'],
    ['scipy', '1.14.1'],
    ['pandas', '2.2.3'],
    ['requests', '2.32.3']
].map(([name, version]) => ({ name, version, editable: name === 'comfyui-frontend-package' }));

const NODES = [
    [
        'ComfyUI-Manager',
        'git',
        'https://github.com/ltdrdata/ComfyUI-Manager',
        'master',
        'a1b2c3d',
        '2026-09-14',
        'Manager for ComfyUI custom nodes'
    ],
    [
        'WOSAI-ComfyUI',
        'git',
        'https://github.com/xujianjian2004/WOSAI-ComfyUI',
        'main',
        'c41a7f9',
        '2026-12-06',
        'Themes, layout, wiring, favourites and highlighting'
    ],
    [
        'rgthree',
        'git',
        'https://github.com/rgthree/rgthree-comfy',
        'main',
        '5f7c1e2',
        '2026-08-30',
        'Workflow nodes for ComfyUI'
    ],
    [
        'ComfyUI-VideoHelperSuite',
        'git',
        'https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite',
        'main',
        'c3d4e5f',
        '2026-09-01',
        'Video processing nodes'
    ],
    [
        'was-node-suite-comfyui',
        'git',
        'https://github.com/javaknight/was-node-suite-comfyui',
        'main',
        'e6f7a8b',
        '2026-07-22',
        'Text and image utilities'
    ]
].map(([name, kind, remote, branch, hash, date, summary]) => ({
    name,
    dirName: name,
    enabled: true,
    isGit: kind === 'git',
    remote,
    branch,
    hash,
    date,
    message: summary,
    hasRequirements: true,
    requirements: []
}));

const REGISTRY = [
    ['ComfyUI-Impact-Pack', 'ComfyUI-Impact-Pack', 'Pack with nodes for impact packs'],
    ['ComfyUI-AnimateDiff-Evolved', 'ComfyUI-AnimateDiff-Evolved', 'AnimateDiff for ComfyUI'],
    ['ComfyUI-Custom-Scripts', 'ComfyUI-Custom-Scripts', 'Various custom nodes'],
    ['ComfyUI-Advanced-ControlNet', 'ComfyUI-Advanced-ControlNet', 'ControlNet with advanced features'],
    ['ComfyUI-GGUF', 'ComfyUI-GGUF', 'Load quantized models with GGUF']
].map(([id, name, description]) => ({
    id,
    name,
    description,
    repository: `https://github.com/${id}`,
    version: '1.0.2',
    downloads: 42000,
    stars: 1800
}));

// Every channel the renderer invokes, answered from the fixtures above.
// Kept electron-free so the Edge fallback driver can reuse the exact same
// data; unknown contract channels get a benign failure shape instead of a
// rejection (an unhandled rejection can pop modals over the screenshots).
function buildHandlers() {
    const handlers = {
        'load-settings': () => SETTINGS,
        'save-settings': () => true,
        'get-launcher-version': () => ({
            version: require('../package.json').version,
            buildDate: '2026-12-02'
        }),
        'git-command': (command) => {
            const cmd = String(command || '');
            if (cmd.includes('--short')) return '9acc82d';
            if (cmd === 'rev-parse HEAD') return '9acc82de6b6fd5a9f128e066156227f709f28a42';
            if (cmd.includes('log -1')) return '2026-10-02 09:14:22 +0800';
            if (cmd.includes('remote get-url')) return 'https://github.com/comfyanonymous/ComfyUI';
            if (cmd.includes('abbrev-ref')) return 'master';
            // The dev list is read from the local history in "hash|subject|date" form.
            if (cmd.startsWith('log '))
                return COMMITS.map(([hash, subject, date]) => `${hash}|${subject}|${date}`).join('\n');
            return '';
        },
        'open-url': () => {},
        'open-directory': () => {},
        'open-terminal': () => {},
        // The renderer reports the active palette so the frame background matches on
        // the next launch; the handler validates a #rrggbb string and returns a boolean.
        'appearance-background': (background) => /^#[0-9a-f]{6}$/i.test(String(background || '')),
        'get-environment-info': () => ({
            comfyDir: 'C:\\ComfyUI_windows_portable\\ComfyUI',
            layout: 'portable',
            python: 'C:\\ComfyUI_windows_portable\\python_embeded\\python.exe',
            pythonSource: 'portable',
            git: 'C:\\ComfyUI_windows_portable\\git\\cmd\\git.exe',
            gitSource: 'portable'
        }),
        'hardware-stats': () => {
            const disks = [
                {
                    path: 'C:',
                    total: 1072675418112,
                    used: 230572797952,
                    free: 842102620160,
                    percent: 21.5,
                    mediaType: 'ssd',
                    busType: 'NVMe',
                    model: 'Samsung SSD 9100 PRO 2TB'
                },
                {
                    path: 'D:',
                    total: 926002778112,
                    used: 726778167296,
                    free: 199224610816,
                    percent: 78.5,
                    mediaType: 'ssd',
                    busType: 'NVMe',
                    model: 'Samsung SSD 9100 PRO 2TB'
                },
                {
                    path: 'E:',
                    total: 4000785879040,
                    used: 13229391872,
                    free: 3987556487168,
                    percent: 0.3,
                    mediaType: 'hdd',
                    busType: 'SATA',
                    model: 'WDC WD40EZAX-00C8UB0'
                },
                {
                    path: 'H:',
                    total: 2048406843392,
                    used: 1611588575232,
                    free: 436818268160,
                    percent: 78.7,
                    mediaType: 'ssd',
                    busType: 'NVMe',
                    model: 'XPG GAMMIX S70 BLADE'
                },
                {
                    path: 'J:',
                    total: 2000389142528,
                    used: 968000000000,
                    free: 1032389142528,
                    percent: 48.4,
                    mediaType: 'removable',
                    busType: 'USB',
                    model: 'WD Elements SE 2622'
                }
            ];
            const gpus = [
                {
                    name: 'NVIDIA GeForce RTX 4090',
                    shortName: 'RTX 4090',
                    vendor: 'nvidia',
                    used: 10980696064,
                    total: 25757220864,
                    percent: 42.6,
                    temperature: 46.2,
                    power: 92.4,
                    driver: '621.47',
                    live: true
                },
                {
                    name: 'NVIDIA GeForce RTX 4070 Ti',
                    shortName: 'RTX 4070 Ti',
                    vendor: 'nvidia',
                    used: 6871947674,
                    total: 12884901888,
                    percent: 53.4,
                    temperature: 52.1,
                    power: 84.3,
                    driver: '621.47',
                    live: true
                }
            ];
            return {
                ok: true,
                at: '2026-12-02T09:14:22.000Z',
                cpu: { name: 'AMD Ryzen 9 7950X 16-Core Processor', ghz: 4.7, percent: 12.4 },
                memory: {
                    total: 68719476736,
                    used: 25769803776,
                    free: 42949672960,
                    percent: 37.5,
                    model: 'A-DATA AX5U6400C3232G-DB500G ×2',
                    modelDetail: 'A-DATA AX5U6400C3232G-DB500G ×2 · 2 × 32 GB · DDR5-6400'
                },
                disk: disks[0],
                disks,
                gpu: gpus[0],
                gpus,
                pytorch: {
                    reserved: 3221225472,
                    total: 25757220864,
                    devices: [
                        { index: 0, reserved: 2147483648, total: 25757220864 },
                        { index: 1, reserved: 1073741824, total: 12884901888 }
                    ]
                },
                runtime: {
                    python: '3.13.12',
                    torch: '2.12.1+cu130',
                    cuda: '13.0',
                    cudnn: '92000',
                    transformers: '5.20.2',
                    comfy: '908b255d',
                    comfyAt: '2026-12-23 04:09',
                    kernel: '0.50.0',
                    frontend: '1.61.21',
                    ffmpeg: '8.1-full_build-www.gyan.dev',
                    packages: {
                        diffusers: '0.43.0',
                        sageattention: '2.2.0+cu130torch2.10.0andhigher.post6'
                    },
                    git: '2.55.0'
                }
            };
        },
        'quick-directories': () => [
            { key: 'rootDir', path: 'C:\\ComfyUI_windows_portable\\ComfyUI', hint: 'ComfyUI' },
            {
                key: 'customNodes',
                path: 'C:\\ComfyUI_windows_portable\\ComfyUI\\custom_nodes',
                hint: 'custom_nodes'
            },
            { key: 'inputDir', path: 'C:\\ComfyUI_windows_portable\\ComfyUI\\input', hint: 'input' },
            { key: 'outputDir', path: 'C:\\ComfyUI_windows_portable\\ComfyUI\\output', hint: 'output' },
            {
                key: 'workflowDir',
                path: 'C:\\ComfyUI_windows_portable\\ComfyUI\\user\\default\\workflows',
                hint: 'workflows'
            },
            { key: 'modelsDir', path: 'C:\\ComfyUI_windows_portable\\ComfyUI\\models', hint: 'models' }
        ],
        'env-packages': () => ({
            ok: true,
            packages: PACKAGES,
            pythonVersion: '3.12.7',
            python: 'C:\\ComfyUI_windows_portable\\python_embeded\\python.exe'
        }),
        'env-versions': () => ({ ok: true, versions: ['2.1.2', '2.0.2', '1.26.4'] }),
        'env-check': () => ({ ok: true, conflicts: [] }),
        'env-deps-report': () => ({ ok: true, uniqueSpecs: [], missing: [] }),
        'backup-history': () => ({ ok: true, history: [] }),
        'backup-precheck': () => ({
            ok: true,
            envRoot: 'C:\\ComfyUI_windows_portable\\python_embeded',
            envName: 'python_embeded',
            bytes: 12884901888,
            files: 41207,
            free: 488204886016
        }),
        'custom-nodes-list': () => ({
            ok: true,
            dir: 'C:\\ComfyUI_windows_portable\\ComfyUI\\custom_nodes',
            items: NODES
        }),
        'custom-node-install-status': () => ({ ok: true, busy: false, progress: null }),
        'custom-nodes-registry': () => ({
            ok: true,
            items: REGISTRY,
            total: REGISTRY.length,
            totalPages: 1,
            page: 1
        }),
        'workflow-list': () => ({
            ok: true,
            root: 'C:\\ComfyUI_windows_portable\\ComfyUI\\user\\default\\workflows',
            categories: ['放大', '重绘'],
            items: [
                {
                    name: '文生图基础工作流',
                    file: 't2i_basic.json',
                    category: '',
                    kind: 'json',
                    size: 14820,
                    mtime: Date.parse('2026-10-02T09:14:22+08:00')
                },
                {
                    name: '高清放大 4x',
                    file: 'upscale_4x.json',
                    category: '放大',
                    kind: 'json',
                    size: 9840,
                    mtime: Date.parse('2026-09-28T21:40:11+08:00')
                },
                {
                    name: '局部重绘',
                    file: 'inpaint.png',
                    category: '重绘',
                    kind: 'png',
                    size: 2351120,
                    mtime: Date.parse('2026-09-21T18:22:03+08:00')
                },
                {
                    name: 'ControlNet 线稿上色',
                    file: 'lineart_color.json',
                    category: '',
                    kind: 'json',
                    size: 21360,
                    mtime: Date.parse('2026-09-09T10:55:47+08:00')
                }
            ]
        }),
        'custom-node-updates': () => ({ ok: true, updates: { 'ComfyUI-Manager': { status: 'behind' } } }),
        'get-ps-bridge-status': () => ({
            state: 'installed',
            code: 'READY',
            canUpdate: true,
            installPath: 'C:\\ComfyUI_windows_portable\\ComfyUI\\custom_nodes\\WOSAI-ComfyUI',
            version: '1.0.0',
            commit: 'c41a7f9b2d3e4f5061728394a5b6c7d8e9f0a1b2',
            repositoryUrl: 'https://github.com/xujianjian2004/WOSAI-ComfyUI'
        }),
        'mirror-test': () => ({ ok: true, results: [] }),
        // Channels added with the later feature waves. The wizard must see a
        // healthy install (installed:true) or it would auto-open over every shot.
        'install-check-state': () => ({
            ok: true,
            installed: true,
            layout: 'portable',
            comfyDir: 'C:\\ComfyUI_windows_portable\\ComfyUI',
            pythonPath: 'C:\\ComfyUI_windows_portable\\python_embeded\\python.exe'
        }),
        'install-detect-python': () => ({
            ok: true,
            pythonPath: 'C:\\Python312\\python.exe',
            source: 'launcher'
        }),
        'install-busy': () => ({ ok: true, busy: false }),
        'env-list': () => ({
            ok: true,
            environments: [
                {
                    id: 'default',
                    name: '默认环境',
                    comfyDir: 'C:\\ComfyUI_windows_portable\\ComfyUI',
                    pythonPath: 'C:\\ComfyUI_windows_portable\\python_embeded\\python.exe',
                    gitPath: ''
                }
            ],
            activeEnvId: 'default',
            settings: SETTINGS
        }),
        'render-guard-get': () => ({
            ok: true,
            current: { mode: 'auto', escalated: false, escalatedFrom: null, gpuDisabled: false },
            state: { mode: 'auto', cleanCount: 0, failures: 0 }
        }),
        'announcement-get': () => ({ ok: true, items: [] }),
        'models-list': () => ({ ok: true, libraries: [] }),
        'package-preview': () => ({ ok: false, code: 'EMPTY' }),
        'update-check': () => ({ ok: true, available: false, current: require('../package.json').version })
    };
    const stubbed = new Set(Object.keys(handlers));
    for (const channel of require('../electron/ipc-contract.cjs').invokeChannels()) {
        if (!stubbed.has(channel)) handlers[channel] = () => ({ ok: false, code: 'CAPTURE_STUB' });
    }
    return handlers;
}

async function main() {
    app.disableHardwareAcceleration();
    await fs.mkdir(output, { recursive: true });
    await app.whenReady();

    // The stable version list comes from the GitHub API. Serve a fixed answer
    // so the captured list never changes from one run to the next. The window runs
    // in its own in-memory session (see below), so the theme and any other storage
    // never leak in from the real app's persisted file:// localStorage.
    const { session } = require('electron');
    const capturePartition = 'capture-docs';
    const captureSession = session.fromPartition(capturePartition);
    captureSession.protocol.handle('https', (request) => {
        const url = new URL(request.url);
        if (url.hostname === 'api.github.com') {
            const json = url.pathname.endsWith('/tags')
                ? RELEASES.map(([tag, sha]) => ({ name: tag, commit: { sha } }))
                : RELEASES.map(([tag, sha, published]) => ({
                      tag_name: tag,
                      name: `ComfyUI ${tag}`,
                      published_at: published,
                      target_commitish: sha
                  }));
            return new Response(JSON.stringify(json), { headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('', { status: 404 });
    });

    const handlers = buildHandlers();
    // An ipcMain handler receives (event, ...args); the fixtures below only
    // care about the arguments.
    for (const [channel, handler] of Object.entries(handlers)) {
        ipcMain.handle(channel, (_event, ...args) => handler(...args));
    }

    const window = new BrowserWindow({
        width: 1280,
        height: 960,
        show: false,
        backgroundColor: '#1A212E',
        webPreferences: {
            partition: capturePartition,
            contextIsolation: true,
            nodeIntegration: false,
            offscreen: true,
            preload: path.join(root, 'electron', 'preload.bundle.cjs')
        }
    });
    window.webContents.on('console-message', (event) => {
        console.log(`[renderer:${event.level}] ${event.message}`);
    });
    await window.loadFile(path.join(buildDirectory, 'index.html'));
    const evaluate = (expression) => window.webContents.executeJavaScript(expression);

    // Pin the palette to 暮色黑 (dusk). The window uses a dedicated in-memory
    // session, so storage starts empty and falls back to the default; writing the
    // id explicitly and reloading makes the intent unmistakable, and the probe
    // below fails the run loudly if the applied theme is ever not dusk.
    await evaluate("localStorage.setItem('launcher_theme_id', 'dusk')");
    const repainted = new Promise((resolve) => window.webContents.once('did-finish-load', resolve));
    window.webContents.reload();
    await repainted;
    const themeProbe = await evaluate(
        "JSON.stringify({stored:localStorage.getItem('launcher_theme_id'), cls:document.documentElement.className, g900:getComputedStyle(document.documentElement).getPropertyValue('--gray-900')})"
    );
    if (!themeProbe.includes('"stored":"dusk"')) throw new Error(`theme not pinned to dusk: ${themeProbe}`);
    console.log(`theme pinned: ${themeProbe}`);

    const clickNav = async (label) => {
        const clicked = await evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)});
      if (!button) return false;
      button.click();
      return true;
    })()`);
        if (!clicked) {
            const labels = await evaluate(
                `[...document.querySelectorAll('button')].map(b => b.textContent.trim()).join(' | ')`
            );
            throw new Error(`Navigation item missing: ${label}\nbuttons: ${labels}`);
        }
        await delay(600);
    };
    const shoot = async (name) => {
        await delay(350);
        const png = (await window.webContents.capturePage()).toPNG();
        const webp = await sharp(png).webp({ quality: 90 }).toBuffer();
        await fs.writeFile(path.join(output, name), webp);
        console.log(`captured ${name}`);
    };
    const clickTab = async (label) => {
        const clicked = await evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)});
      if (!button) return false;
      button.click();
      return true;
    })()`);
        if (!clicked) throw new Error(`Tab missing: ${label}`);
        await delay(800);
    };

    await delay(1200);
    await shoot('启动.webp');

    await clickNav('控制台');
    await shoot('控制台.webp');

    await clickNav('版本');
    await delay(1500);
    await shoot('稳定版本.webp');
    await clickTab('开发版本');
    await shoot('开发版本.webp');
    await clickTab('插件');
    await shoot('插件.webp');
    await clickTab('安装插件');
    await shoot('安装插件.webp');

    await clickNav('资源');
    await shoot('资源.webp');

    await clickNav('维护');
    await clickTab('环境');
    await shoot('维护.webp');
    await clickTab('备份');
    await shoot('备份.webp');
    await clickTab('模型库');
    await shoot('模型库.webp');
    await clickTab('整合包');
    await shoot('整合包.webp');

    await clickNav('设置');
    await clickTab('通用'); // the page remembers the last tab; pin it for a stable shot
    await shoot('设置.webp');
    await clickTab('环境');
    await shoot('设置_环境.webp');

    await clickNav('外观');
    await shoot('主题.webp');

    await clickNav('关于');
    await shoot('关于.webp');

    window.destroy();
    app.quit();
}

if (require.main === module) {
    main().catch((error) => {
        console.error(error);
        app.exit(1);
    });
}

module.exports = { buildHandlers, RELEASES, COMMITS, SETTINGS, root, buildDirectory, output, delay };

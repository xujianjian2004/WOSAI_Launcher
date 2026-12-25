'use strict';

/**
 * Hardware metrics for the dashboard panel.
 *
 * Mirrors what the WOSAI-ComfyUI device panel shows, but sampled from the
 * launcher process instead of ComfyUI's Python runtime: CPU/RAM come from Node,
 * the disk from statfs, the GPU from nvidia-smi, and the PyTorch reservation
 * from ComfyUI's own /system_stats when it happens to be running.
 *
 * Static CIM inventory, GPU parsing and process execution live in sibling
 * modules; this file owns live sampling, runtime probing and aggregation.
 */

const os = require('os');
const path = require('path');
const fsp = require('fs').promises;
const { run } = require('./hardware-common.cjs');
const gpu = require('./hardware-gpu.cjs');
const inventory = require('./hardware-inventory.cjs');

const { nvidiaGpusInfo, mergeGpus } = gpu;
const { inventoryInfo, annotateDisks, memoryWithModules } = inventory;

// Aggregate idle/total jiffies across every core. The usage percentage is the
// drop in idle share between two samples, so it is a true load figure rather
// than the instantaneous clock speed.
function cpuTimes() {
    let idle = 0;
    let total = 0;
    for (const cpu of os.cpus()) {
        for (const key of Object.keys(cpu.times)) total += cpu.times[key];
        idle += cpu.times.idle || 0;
    }
    return { idle, total };
}

// Kept between collect() calls (the dashboard polls every five seconds) so the
// delta spans the poll interval; the first call seeds with a short sample.
let prevCpuTimes = null;
// The dashboard poll and a manual refresh (or a background dock task) can call
// cpuInfo concurrently. Without a guard both read the same baseline and the
// second sees a ~0 delta → a bogus CPU%. Share one in-flight sample instead.
let cpuInflight = null;

function sampleCpu() {
    const cpu = os.cpus()[0];
    const name = cpu
        ? String(cpu.model || '')
              .replace(/\s+/g, ' ')
              .trim()
        : '';
    const ghz = cpu && cpu.speed ? Math.round(cpu.speed) / 1000 : 0;
    const sample = async () => {
        if (!prevCpuTimes) {
            prevCpuTimes = cpuTimes();
            await new Promise((resolve) => setTimeout(resolve, 200));
        }
        const current = cpuTimes();
        const deltaTotal = current.total - prevCpuTimes.total;
        const deltaIdle = current.idle - prevCpuTimes.idle;
        prevCpuTimes = current;
        const percent =
            deltaTotal > 0
                ? Number(Math.min(100, Math.max(0, (1 - deltaIdle / deltaTotal) * 100)).toFixed(1))
                : 0;
        return { name, ghz, percent };
    };
    return sample();
}

async function cpuInfo() {
    if (cpuInflight) return cpuInflight;
    cpuInflight = sampleCpu().finally(() => {
        cpuInflight = null;
    });
    return cpuInflight;
}

function memoryInfo() {
    const total = os.totalmem();
    const free = os.freemem();
    const used = Math.max(total - free, 0);
    return {
        used,
        total,
        percent: total ? Number(((used / total) * 100).toFixed(1)) : 0
    };
}

async function diskInfo(target) {
    const drive = path.parse(target || process.cwd()).root || 'C:\\';
    try {
        const stats = await fsp.statfs(drive);
        const total = Number(stats.bsize) * Number(stats.blocks);
        const free = Number(stats.bsize) * Number(stats.bfree);
        const used = Math.max(total - free, 0);
        return {
            path: drive.replace(/\\$/, ''),
            used,
            total,
            percent: total ? Number(((used / total) * 100).toFixed(1)) : 0
        };
    } catch (_error) {
        return null;
    }
}

/**
 * Every mountable drive (P1 dashboard: the 磁盘 tile lists them all). One
 * parallel statfs sweep over A–Z — a syscall each, no process spawn; letters
 * that do not exist (or empty media) reject and drop out, zero-size volumes
 * (card readers idle) are filtered too. Fixed letters sort first by design
 * (letter order), network mounts simply land at their letter.
 */
async function disksInfo() {
    const letters = [];
    for (let i = 0; i < 26; i++) letters.push(String.fromCharCode(65 + i));
    const results = await Promise.all(
        letters.map(async (letter) => {
            try {
                const stats = await fsp.statfs(letter + ':\\');
                const total = Number(stats.bsize) * Number(stats.blocks);
                if (!total) return null;
                const free = Number(stats.bsize) * Number(stats.bfree);
                const used = Math.max(total - free, 0);
                return {
                    path: letter + ':',
                    used,
                    free,
                    total,
                    percent: Number(((used / total) * 100).toFixed(1))
                };
            } catch (_error) {
                return null;
            }
        })
    );
    return results.filter(Boolean);
}

async function gpusInfo(inventory) {
    const inv = inventory || (await inventoryInfo());
    const smi = await nvidiaGpusInfo();
    return mergeGpus(smi, inv && inv.gpus);
}

/** ISO timestamp → local "YYYY-MM-DD HH:mm" (null for empty/invalid input). */
function formatCommitTime(value) {
    if (!value) return null;
    const date = new Date(String(value).trim());
    if (Number.isNaN(date.getTime())) return null;
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** PyTorch's reservation is only visible from inside ComfyUI. */
async function pytorchInfo(port) {
    if (!port) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 900);
    try {
        const response = await fetch(`http://127.0.0.1:${port}/system_stats`, { signal: controller.signal });
        if (!response.ok) return null;
        const payload = await response.json();
        const devices = (Array.isArray(payload.devices) ? payload.devices : [])
            .map((device, ordinal) => ({
                index: Number.isInteger(device && device.index) ? device.index : ordinal,
                reserved: Number(device && device.torch_vram_total) || 0,
                total: Number(device && device.vram_total) || 0
            }))
            .filter((device) => device.total > 0);
        if (!devices.length) return null;
        const primary = devices[0];
        return { reserved: primary.reserved, total: primary.total, devices };
    } catch (_error) {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Versions of the runtime ComfyUI actually uses. One Python start gives torch,
 * CUDA and cuDNN together, and the result is cached: the dashboard polls every
 * five seconds, and spawning an interpreter that often would be silly.
 */
const RUNTIME_TTL_MS = 5 * 60 * 1000;
const RUNTIME_MISSING_TTL_MS = 15 * 1000;
let runtimeCache = { at: 0, ttl: RUNTIME_TTL_MS, dir: '', value: null };

// A missing interpreter (or a failed probe) is retried soon so a freshly installed
// Python shows up without a restart; healthy probes cache for the full 5 minutes.
function runtimeCacheTtlMs(info, hasPython) {
    return hasPython && info && info.python ? RUNTIME_TTL_MS : RUNTIME_MISSING_TTL_MS;
}

// The cache belongs to one install root: after an environment switch the next
// poll must probe the NEW checkout instead of serving the old env's torch/kernel.
function runtimeCacheKey(comfyDir) {
    const resolved = path.resolve(String(comfyDir || ''));
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

// The AI-stack packages a ComfyUI pack is judged by (石头版 keeps the same
// roster). `|` separates distribution aliases — first installed wins, so the
// three opencv flavors report as one row instead of three.
const STACK_PACKAGES = [
    'torchvision',
    'torchaudio',
    'transformers',
    'diffusers',
    'accelerate',
    'safetensors',
    'numpy',
    'Pillow',
    'einops',
    'spandrel',
    'fastapi',
    'sageattention',
    'flash-attn',
    'xformers',
    'llama-cpp-python',
    'triton-windows|triton',
    'opencv-contrib-python-headless|opencv-python-headless|opencv-python',
    'comfyui-frontend-package'
];

const PROBE = [
    'import json, sys',
    'data = {"python": sys.version.split()[0], "packages": {}}',
    'try:',
    '    import torch',
    '    data["torch"] = torch.__version__',
    '    data["cuda"] = torch.version.cuda or ""',
    '    data["cudnn"] = str(torch.backends.cudnn.version() or "")',
    'except Exception:',
    '    pass',
    'try:',
    '    from importlib.metadata import version',
    '    for spec in ' + JSON.stringify(STACK_PACKAGES) + ':',
    '        for dist in spec.split("|"):',
    '            try:',
    '                data["packages"][spec] = version(dist)',
    '                break',
    '            except Exception:',
    '                continue',
    'except Exception:',
    '    pass',
    'print(json.dumps(data))'
].join('\n');

async function runtimeInfo(comfyDir) {
    const cacheKey = runtimeCacheKey(comfyDir);
    if (
        runtimeCache.value &&
        runtimeCache.dir === cacheKey &&
        Date.now() - runtimeCache.at < (runtimeCache.ttl || RUNTIME_TTL_MS)
    ) {
        return runtimeCache.value;
    }

    const fsSync = require('fs');
    const environment = require('./environment.cjs');
    const python = environment.resolvePython(comfyDir, {}, fsSync).executable;
    const git = environment.resolveGit(comfyDir, {}, fsSync, process.env).executable;
    const comfySource = path.join(comfyDir || '', 'ComfyUI');

    const [probe, comfyRef, gitVersion, ffmpegVersion] = await Promise.all([
        python ? run(python, ['-c', PROBE], 20000) : null,
        // One git call returns both the 8-char commit and its commit timestamp
        // (ISO 8601); the copy report shows the commit followed by local time.
        git ? run(git, ['-C', comfySource, 'log', '-1', '--format=%h%x09%cI', '--abbrev=8'], 8000) : null,
        git ? run(git, ['--version'], 5000) : null,
        run('ffmpeg', ['-version'], 5000)
    ]);

    let parsed = {};
    try {
        parsed = probe ? JSON.parse(probe) : {};
    } catch (_error) {
        parsed = {};
    }
    const packages = parsed.packages || {};

    // Kernel release version (0.49.3-style) lives in comfyui_version.py on newer
    // sources; the git hash alone is what the old packs can offer.
    let kernel = null;
    try {
        const versionFile = fsSync.readFileSync(path.join(comfySource, 'comfyui_version.py'), 'utf8');
        kernel = (versionFile.match(/__version__\s*=\s*["']([^"']+)["']/) || [])[1] || null;
    } catch (_error) {
        /* pre-version-file checkout */
    }

    let comfy = null;
    let comfyAt = null;
    if (comfyRef) {
        const [hash, committedAt] = String(comfyRef).split('\t');
        comfy = (hash || '').trim() || null;
        comfyAt = formatCommitTime(committedAt);
    }

    const runtime = {
        python: parsed.python || null,
        torch: parsed.torch || null,
        cuda: parsed.cuda || null,
        cudnn: parsed.cudnn || null,
        transformers: packages.transformers || null,
        comfy,
        comfyAt,
        kernel,
        frontend: packages['comfyui-frontend-package'] || null,
        ffmpeg: ffmpegVersion ? (ffmpegVersion.match(/ffmpeg version (\S+)/) || [])[1] || null : null,
        packages,
        git: gitVersion ? gitVersion.replace(/^git version\s+/i, '').split('.windows')[0] : null
    };
    // A missing interpreter is a setup problem, not a transient one: cache it too
    // but retry sooner so installing Python shows up without a restart.
    runtimeCache = {
        at: Date.now(),
        ttl: runtimeCacheTtlMs(runtime, Boolean(python)),
        dir: cacheKey,
        value: runtime
    };
    return runtime;
}

async function collect({ comfyDir, port, comfyRunning } = {}) {
    const [smiGpus, rawDisks, cpu, inventory] = await Promise.all([
        nvidiaGpusInfo(),
        disksInfo(),
        cpuInfo(),
        inventoryInfo()
    ]);
    const gpus = mergeGpus(smiGpus, inventory.gpus);
    const disks = annotateDisks(rawDisks, inventory);
    // The pack's own drive stays the headline `disk` (tile title, copy report);
    // it is picked from the same sweep so the two views can never disagree.
    const wanted = (path.parse(comfyDir || process.cwd()).root || 'C:\\').replace(/\\$/, '');
    const disk = disks.find((d) => d.path === wanted) || disks[0] || null;
    const pytorch = comfyRunning ? await pytorchInfo(port) : null;
    const runtime = await runtimeInfo(comfyDir);
    return {
        ok: true,
        at: new Date().toISOString(),
        cpu,
        memory: memoryWithModules(memoryInfo(), inventory),
        disk,
        disks,
        gpu: gpus[0] || null,
        gpus,
        pytorch,
        runtime
    };
}

module.exports = {
    ...gpu,
    ...inventory,
    collect,
    cpuInfo,
    memoryInfo,
    diskInfo,
    disksInfo,
    gpusInfo,
    runtimeCacheKey,
    runtimeCacheTtlMs,
    pytorchInfo,
    runtimeInfo,
    formatCommitTime
};

'use strict';

/**
 * Hardware metrics for the dashboard panel.
 *
 * Mirrors what the WOSAI-ComfyUI device panel shows, but sampled from the
 * launcher process instead of ComfyUI's Python runtime: CPU/RAM come from Node,
 * the disk from statfs, the GPU from nvidia-smi, and the PyTorch reservation
 * from ComfyUI's own /system_stats when it happens to be running.
 */

const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const fsp = require('fs').promises;

const MIB = 1024 * 1024;

function run(exe, args, timeoutMs = 4000) {
    return new Promise((resolve) => {
        execFile(
            exe,
            args,
            { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 },
            (error, stdout) => {
                resolve(error ? null : String(stdout || '').trim());
            }
        );
    });
}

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
    const run = async () => {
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
    return run();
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

// ───────────────────── static hardware inventory (CIM) ─────────────────────
// Memory module models and SSD/HDD media types never change while the
// machine runs, so they are probed once and cached instead of spawning a
// PowerShell process on every five-second poll. Win32_PhysicalMemory and
// Get-PhysicalDisk are the WMIC successors still present on Win10/11.

const INVENTORY_TTL_MS = 10 * 60 * 1000;
const INVENTORY_RETRY_MS = 60 * 1000;
const MEMORY_TYPE_LABELS = { 20: 'DDR', 21: 'DDR2', 22: 'DDR2', 24: 'DDR3', 26: 'DDR4', 34: 'DDR5' };

// The CIM query is one -Command string; Console.OutputEncoding forces UTF-8
// so non-ASCII vendor/model names survive the pipe. Drive letters map to the
// physical disk behind their partition, which is where MediaType lives.
const INVENTORY_SCRIPT = [
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false);',
    "$ErrorActionPreference = 'SilentlyContinue';",
    '$mem = @(Get-CimInstance Win32_PhysicalMemory | ForEach-Object {',
    '  [pscustomobject]@{',
    '    manufacturer = [string]$_.Manufacturer;',
    '    partNumber = ([string]$_.PartNumber).Trim();',
    '    capacity = [double]$_.Capacity;',
    '    speed = [int]$_.ConfiguredClockSpeed;',
    '    ratedSpeed = [int]$_.Speed;',
    '    memoryType = [int]$_.SMBIOSMemoryType',
    '  }',
    '});',
    '$disks = @();',
    'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=2 OR DriveType=3" | ForEach-Object {',
    '  $letter = [string]$_.DeviceID;',
    '  $part = $null; $pd = $null; $d = $null;',
    '  try { $part = Get-Partition -DriveLetter $letter.TrimEnd(":") -ErrorAction Stop } catch {}',
    '  if ($part) {',
    '    try { $pd = Get-PhysicalDisk -DeviceNumber $part.DiskNumber -ErrorAction Stop } catch {}',
    '    try { $d = Get-Disk -Number $part.DiskNumber -ErrorAction Stop } catch {}',
    '  }',
    '  $model = if ($d -and $d.FriendlyName) { [string]$d.FriendlyName } elseif ($pd -and $pd.FriendlyName) { [string]$pd.FriendlyName } else { "" };',
    '  $media = if ($pd -and $pd.MediaType) { [string]$pd.MediaType } elseif ($d -and $d.MediaType) { [string]$d.MediaType } else { "" };',
    '  $bus = if ($pd -and $pd.BusType) { [string]$pd.BusType } elseif ($d -and $d.BusType) { [string]$d.BusType } else { "" };',
    '  $disks += [pscustomobject]@{ letter = $letter; model = $model; mediaType = $media; busType = $bus }',
    '};',
    // Registry DriverDesc → qwMemorySize gives true 64-bit VRAM (AdapterRAM
    // saturates at 4 GB); match by adapter name, fall back to AdapterRAM.
    '$vram = @{};',
    "Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}' -ErrorAction SilentlyContinue | ForEach-Object {",
    '  $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue;',
    '  if ($p -and $p.DriverDesc) {',
    '    $q = 0; $m = 0;',
    "    if ($p.'HardwareInformation.qwMemorySize') { try { $q = [double]$p.'HardwareInformation.qwMemorySize' } catch {} };",
    "    if ($p.'HardwareInformation.MemorySize') { try { $m = [double]$p.'HardwareInformation.MemorySize' } catch {} };",
    '    if ($q -gt 0 -or $m -gt 0) { $vram[[string]$p.DriverDesc] = [Math]::Max($q, $m) }',
    '  }',
    '};',
    '$gpus = @();',
    'Get-CimInstance Win32_VideoController | ForEach-Object {',
    '  $ram = 0; try { $ram = [double]$_.AdapterRAM } catch {};',
    '  $reg = 0; if ($_.Name -and $vram.ContainsKey([string]$_.Name)) { $reg = [double]$vram[[string]$_.Name] };',
    '  $gpus += [pscustomobject]@{ name = [string]$_.Name; vendor = [string]$_.AdapterCompatibility; vram = [Math]::Max($ram, $reg); driver = [string]$_.DriverVersion; pnpId = [string]$_.PNPDeviceID }',
    '};',
    '[pscustomobject]@{ memory = $mem; disks = $disks; gpus = $gpus } | ConvertTo-Json -Depth 5 -Compress'
].join(' ');

let inventoryCache = null;
let inventoryInflight = null;

function cleanInventoryLabel(value) {
    const text = String(value == null ? '' : value)
        .replace(/\s+/g, ' ')
        .trim();
    if (!text) return '';
    if (/^(unknown|not specified|default string|none|n\/a|to be filled by o\.e\.m\.?|oem)$/i.test(text))
        return '';
    return text;
}

/** SSD/HDD/removable from physical-disk media + bus; null when unknown. */
function classifyMediaType(mediaType, busType) {
    const media = String(mediaType || '').toLowerCase();
    if (media.includes('ssd')) return 'ssd';
    if (media.includes('hdd')) return 'hdd';
    const bus = String(busType || '').toLowerCase();
    if (bus.includes('nvme')) return 'ssd';
    if (bus.includes('usb')) return 'removable';
    return null;
}

/** Fold identical DIMMs into one model line plus a verbose detail string. */
function formatMemoryModules(modules) {
    const rows = (Array.isArray(modules) ? modules : [])
        .map((m) => ({
            manufacturer: cleanInventoryLabel(m && m.manufacturer),
            partNumber: cleanInventoryLabel(m && m.partNumber),
            capacity: Number(m && m.capacity) || 0,
            speed: Number(m && m.speed) || 0,
            memoryType: Number(m && m.memoryType) || 0
        }))
        .filter((m) => m.partNumber || m.manufacturer);
    if (!rows.length) return { model: null, modelDetail: null };

    const groups = new Map();
    for (const row of rows) {
        const key = [row.manufacturer, row.partNumber, row.capacity, row.speed, row.memoryType].join('|');
        const group = groups.get(key) || { ...row, count: 0 };
        group.count += 1;
        groups.set(key, group);
    }
    const labelOf = (group) => [group.manufacturer, group.partNumber].filter(Boolean).join(' ') || 'Unknown';
    const list = [...groups.values()];
    const model = list
        .map((group) => `${labelOf(group)}${group.count > 1 ? ` ×${group.count}` : ''}`)
        .join(' + ');
    const modelDetail = list
        .map((group) => {
            const type = MEMORY_TYPE_LABELS[group.memoryType] || '';
            const speed = group.speed > 0 ? (type ? `${type}-${group.speed}` : `${group.speed} MT/s`) : type;
            return [
                `${labelOf(group)}${group.count > 1 ? ` ×${group.count}` : ''}`,
                group.capacity > 0
                    ? `${group.count} × ${Math.round(group.capacity / (1024 * 1024 * 1024))} GB`
                    : '',
                speed
            ]
                .filter(Boolean)
                .join(' · ');
        })
        .join(' / ');
    return { model, modelDetail };
}

/** Parse the inventory JSON defensively (PS 5.1 collapses 1-item arrays). */
function parseInventoryOutput(text) {
    const empty = { memory: [], disks: {}, gpus: [] };
    if (!text) return empty;
    let raw;
    try {
        raw = JSON.parse(
            String(text)
                .replace(/^\uFEFF/, '')
                .trim()
        );
    } catch (_error) {
        return empty;
    }
    if (!raw || typeof raw !== 'object') return empty;
    const list = (value) =>
        Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : [];
    const memory = list(raw.memory)
        .map((m) => ({
            manufacturer: cleanInventoryLabel(m && m.manufacturer),
            partNumber: cleanInventoryLabel(m && m.partNumber),
            capacity: Number(m && m.capacity) || 0,
            speed: Number(m && (m.speed || m.ratedSpeed)) || 0,
            memoryType: Number(m && m.memoryType) || 0
        }))
        .filter((m) => m.capacity > 0 || m.partNumber);
    const disks = {};
    for (const d of list(raw.disks)) {
        const key = String((d && d.letter) || '')
            .trim()
            .toUpperCase();
        if (!/^[A-Z]:$/.test(key)) continue;
        const model = cleanInventoryLabel(d && d.model);
        const busType = cleanInventoryLabel(d && d.busType);
        disks[key] = {
            model: model || null,
            busType: busType || null,
            mediaType: classifyMediaType(d && d.mediaType, busType)
        };
    }
    const gpus = normalizeCimGpus(list(raw.gpus));
    return { memory, disks, gpus };
}

function annotateDisks(disks, inventory) {
    const byLetter = (inventory && inventory.disks) || {};
    return (disks || []).map((disk) => {
        const found = byLetter[String(disk.path || '').toUpperCase()];
        if (!found) return disk;
        return { ...disk, mediaType: found.mediaType, busType: found.busType, model: found.model };
    });
}

function memoryWithModules(memory, inventory) {
    const { model, modelDetail } = formatMemoryModules(inventory && inventory.memory);
    return { ...memory, model, modelDetail };
}

async function inventoryInfo() {
    if (process.platform !== 'win32') return { memory: [], disks: {}, gpus: [] };
    if (inventoryCache && Date.now() - inventoryCache.at < inventoryCache.ttl) return inventoryCache.value;
    if (inventoryInflight) return inventoryInflight;
    inventoryInflight = (async () => {
        let output = '';
        try {
            const args = ['-NoProfile', '-NonInteractive', '-Command', INVENTORY_SCRIPT];
            const exe = path.join(
                process.env.SystemRoot || 'C:\\Windows',
                'System32',
                'WindowsPowerShell',
                'v1.0',
                'powershell.exe'
            );
            output = await run(exe, args, 15000);
            if (!output) output = await run('powershell.exe', args, 15000);
        } catch (_error) {
            output = '';
        }
        const parsed = parseInventoryOutput(output);
        const hasData =
            parsed.memory.length > 0 || Object.keys(parsed.disks).length > 0 || parsed.gpus.length > 0;
        inventoryCache = {
            at: Date.now(),
            value: parsed,
            ttl: hasData ? INVENTORY_TTL_MS : INVENTORY_RETRY_MS
        };
        return parsed;
    })().finally(() => {
        inventoryInflight = null;
    });
    return inventoryInflight;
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

let smiPath = '';
// Cache the "no NVIDIA GPU" outcome too: without it, every 5s poll on an AMD/
// Intel-only machine spawns two failing nvidia-smi probes (System32 + PATH) that
// each burn up to 2.5s. Re-probe only after the TTL so a GPU added mid-session
// (rare, but possible with eGPU/driver install) is still eventually detected.
let smiNegativeAt = 0;
const SMI_NEGATIVE_TTL = 5 * 60 * 1000;

async function resolveSmi() {
    if (smiPath) return smiPath;
    if (smiNegativeAt && Date.now() - smiNegativeAt < SMI_NEGATIVE_TTL) return '';
    const candidate = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe');
    const output = await run(candidate, ['--query-gpu=name', '--format=csv,noheader'], 2500);
    if (output) {
        smiPath = candidate;
        return smiPath;
    }
    const onPath = await run('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader'], 2500);
    if (onPath) {
        smiPath = 'nvidia-smi';
        return smiPath;
    }
    smiNegativeAt = Date.now();
    return '';
}

function shortGpuName(name) {
    return String(name || '')
        .replace(/\((R|TM)\)/gi, '')
        .replace(/^(NVIDIA|AMD|Intel)\s+(GeForce|Radeon|Arc)?\s*/i, '')
        .replace(/\s+/g, ' ')
        .trim();
}

const VIRTUAL_GPU_RE =
    /(microsoft basic|remote display|virtual display|virtual machine|vmware|virtualbox|citrix|parsec|spacedesk|teamviewer|anydesk|mirror driver|iddsampledriver|indirect display|gameviewer|sunshine|apollo|meta quest|oculus|warp)/i;

/** Vendor tag from the adapter name or WMI compatibility string. */
function detectGpuVendor(name, compatibility) {
    const text = `${name || ''} ${compatibility || ''}`.toLowerCase();
    if (/nvidia|geforce|quadro|tesla|rtx|gtx/.test(text)) return 'nvidia';
    if (/amd|radeon|advanced micro devices|\bati\b/.test(text)) return 'amd';
    if (/intel|\barc\b/.test(text)) return 'intel';
    return 'other';
}

/**
 * CIM's Win32_VideoController lists every display adapter (AMD / Intel /
 * eGPU), but virtual display drivers pollute the list and AdapterRAM saturates
 * at 4 GB. Drop virtual adapters, trust registry VRAM when available, and keep
 * live fields null because Windows exposes no per-adapter counters here.
 */
function normalizeCimGpus(rows) {
    const list = Array.isArray(rows) ? rows : rows && typeof rows === 'object' ? [rows] : [];
    const out = [];
    for (const row of list) {
        const name = cleanInventoryLabel(row && row.name);
        if (!name) continue;
        const vendor = detectGpuVendor(name, row && row.vendor);
        const pnpId = String((row && row.pnpId) || '');
        if (VIRTUAL_GPU_RE.test(name) || /^ROOT\\/i.test(pnpId) || VIRTUAL_GPU_RE.test(pnpId)) continue;
        const vram = Number(row && row.vram);
        const total = Number.isFinite(vram) && vram > 0 ? vram : null;
        out.push({
            name,
            shortName: shortGpuName(name),
            vendor,
            used: null,
            total,
            percent: null,
            temperature: null,
            power: null,
            driver: cleanInventoryLabel(row && row.driver),
            live: false
        });
    }
    return out;
}

/** Parse every nvidia-smi CSV row into a live GPU (MIG rows included). */
function parseSmiGpus(output) {
    const num = (value) => {
        if (value == null || value === '' || value === '[N/A]' || value === '[Not Supported]') return null;
        const n = Number(value);
        return Number.isFinite(n) ? n : null;
    };
    return String(output || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
            const [name, used, total, temperature, power, driver] = line
                .split(',')
                .map((part) => part.trim());
            const totalMiB = Number(total);
            const usedMiB = Number(used);
            if (!name || !Number.isFinite(totalMiB) || totalMiB <= 0 || !Number.isFinite(usedMiB))
                return null;
            const usedBytes = usedMiB * MIB;
            const totalBytes = totalMiB * MIB;
            return {
                name,
                shortName: shortGpuName(name),
                vendor: 'nvidia',
                used: usedBytes,
                total: totalBytes,
                percent: Number(((usedMiB / totalMiB) * 100).toFixed(1)),
                temperature: num(temperature),
                power: num(power),
                driver: driver && driver !== '[N/A]' ? driver : '',
                live: true
            };
        })
        .filter(Boolean);
}

/**
 * nvidia-smi is authoritative for NVIDIA cards (live usage, temp, power); CIM
 * adds AMD/Intel and any adapter nvidia-smi did not report. When nvidia-smi
 * works, its CIM duplicates are dropped by vendor so a card is listed once.
 */
function mergeGpus(smiGpus, cimGpus) {
    const live = Array.isArray(smiGpus) ? smiGpus : [];
    const liveNames = new Set(live.map((gpu) => String(gpu.name || '').toLowerCase()));
    const merged = [...live];
    for (const gpu of Array.isArray(cimGpus) ? cimGpus : []) {
        if (!gpu || !gpu.name) continue;
        if (liveNames.has(gpu.name.toLowerCase())) continue;
        if (live.length && gpu.vendor === 'nvidia') continue;
        merged.push(gpu);
    }
    return merged;
}

/**
 * Every installed GPU. nvidia-smi is probed on each poll (it covers all
 * NVIDIA cards and eGPUs, and is quick); the CIM list is cached with the
 * inventory so AMD/Intel cards cost no extra PowerShell spawn.
 */
async function nvidiaGpusInfo() {
    const exe = await resolveSmi();
    if (!exe) return [];
    const output = await run(
        exe,
        [
            '--query-gpu=index,name,memory.used,memory.total,temperature.gpu,power.draw,driver_version',
            '--format=csv,noheader,nounits'
        ],
        4000
    );
    if (!output) return [];
    // The leading index is only for stable ordering; it is stripped before parse.
    return parseSmiGpus(
        output
            .split(/\r?\n/)
            .map((line) => line.replace(/^\s*\d+\s*,\s*/, ''))
            .join('\n')
    );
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
    collect,
    cpuInfo,
    memoryInfo,
    diskInfo,
    disksInfo,
    gpusInfo,
    runtimeCacheKey,
    runtimeCacheTtlMs,
    nvidiaGpusInfo,
    parseSmiGpus,
    normalizeCimGpus,
    mergeGpus,
    detectGpuVendor,
    shortGpuName,
    pytorchInfo,
    runtimeInfo,
    inventoryInfo,
    classifyMediaType,
    formatMemoryModules,
    parseInventoryOutput,
    annotateDisks,
    memoryWithModules,
    formatCommitTime
};

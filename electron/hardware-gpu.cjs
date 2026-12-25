'use strict';

const path = require('path');
const { MIB, run, cleanInventoryLabel } = require('./hardware-common.cjs');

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
 * Every installed NVIDIA GPU. nvidia-smi is probed on each poll (it covers all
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

module.exports = {
    shortGpuName,
    detectGpuVendor,
    normalizeCimGpus,
    parseSmiGpus,
    mergeGpus,
    nvidiaGpusInfo
};

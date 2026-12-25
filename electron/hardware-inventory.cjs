'use strict';

// ───────────────────── static hardware inventory (CIM) ─────────────────────
// Memory module models and SSD/HDD media types never change while the
// machine runs, so they are probed once and cached instead of spawning a
// PowerShell process on every five-second poll. Win32_PhysicalMemory and
// Get-PhysicalDisk are the WMIC successors still present on Win10/11.

const path = require('path');
const { run, cleanInventoryLabel } = require('./hardware-common.cjs');
const { normalizeCimGpus } = require('./hardware-gpu.cjs');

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

module.exports = {
    inventoryInfo,
    classifyMediaType,
    formatMemoryModules,
    parseInventoryOutput,
    annotateDisks,
    memoryWithModules
};

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const os = require('os');
const path = require('path');

const hardware = require('../electron/hardware-stats.cjs');

function mockServer(payload, status = 200) {
    return new Promise((resolve) => {
        const server = http.createServer((request, response) => {
            response.writeHead(status, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify(payload));
        });
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

test('pytorch reservation is read from ComfyUI system_stats', async (t) => {
    const server = await mockServer({
        devices: [
            {
                name: 'cuda:0',
                type: 'cuda',
                index: 0,
                vram_total: 25757220864,
                vram_free: 20000000000,
                torch_vram_total: 2684354560,
                torch_vram_free: 23072866304
            }
        ]
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const port = server.address().port;

    const result = await hardware.pytorchInfo(port);
    assert.equal(result.reserved, 2684354560);
    assert.equal(result.total, 25757220864);
});

test('pytorch info is null when ComfyUI is not answering', async () => {
    // Port 1 is never a ComfyUI instance; the probe must fail quietly.
    assert.equal(await hardware.pytorchInfo(1), null);
    assert.equal(await hardware.pytorchInfo(0), null);
});

test('pytorch info ignores responses without a device list', async (t) => {
    const server = await mockServer({ devices: [] });
    t.after(() => new Promise((resolve) => server.close(resolve)));
    assert.equal(await hardware.pytorchInfo(server.address().port), null);
});

test('cpu and memory metrics are self-consistent', async () => {
    const cpu = await hardware.cpuInfo();
    assert.equal(typeof cpu.name, 'string');
    assert.ok(cpu.name.length > 0);
    assert.ok(cpu.ghz >= 0);
    assert.ok(typeof cpu.percent === 'number' && cpu.percent >= 0 && cpu.percent <= 100);

    const memory = hardware.memoryInfo();
    assert.ok(memory.total > 0);
    assert.ok(memory.used >= 0 && memory.used <= memory.total);
    assert.ok(memory.percent >= 0 && memory.percent <= 100);
});

test('disk usage is reported for the volume that holds the install', async () => {
    const disk = await hardware.diskInfo(os.tmpdir());
    assert.ok(disk, 'statfs should succeed for the temp directory');
    assert.match(disk.path, /^[A-Za-z]:$/);
    assert.ok(disk.total > 0);
    assert.ok(disk.percent >= 0 && disk.percent <= 100);
});

test('a missing volume does not throw', async () => {
    assert.equal(await hardware.diskInfo('Q:\\definitely-missing'), null);
});

test('disksInfo lists every mountable volume, letter order', async () => {
    const disks = await hardware.disksInfo();
    assert.ok(Array.isArray(disks) && disks.length >= 1, 'at least the system drive');
    const letters = disks.map((d) => d.path);
    assert.deepStrictEqual(letters, [...letters].sort(), 'sorted by drive letter');
    for (const d of disks) {
        assert.match(d.path, /^[A-Z]:$/);
        assert.ok(d.total > 0, `${d.path} has size`);
        assert.ok(d.percent >= 0 && d.percent <= 100, `${d.path} percent sane`);
        assert.ok(Math.abs(d.used + d.free - d.total) <= 4096, `${d.path} adds up`);
    }
});

test('memory modules fold identical DIMMs into one model line', () => {
    const modules = [0, 1].map(() => ({
        manufacturer: 'A-DATA ',
        partNumber: ' AX5U6400C3232G-DB500G ',
        capacity: 32 * 1024 ** 3,
        speed: 6400,
        memoryType: 34
    }));
    const info = hardware.formatMemoryModules(modules);
    assert.equal(info.model, 'A-DATA AX5U6400C3232G-DB500G ×2');
    assert.match(info.modelDetail, /2 × 32 GB/);
    assert.match(info.modelDetail, /DDR5-6400/);
});

test('memory module formatting tolerates garbage and mixed sticks', () => {
    assert.deepEqual(hardware.formatMemoryModules(null), { model: null, modelDetail: null });
    assert.deepEqual(hardware.formatMemoryModules([]), { model: null, modelDetail: null });
    assert.deepEqual(
        hardware.formatMemoryModules([{ manufacturer: 'Unknown', partNumber: ' ', capacity: 0 }]),
        { model: null, modelDetail: null }
    );
    const mixed = hardware.formatMemoryModules([
        {
            manufacturer: 'Kingston',
            partNumber: 'KF560C36',
            capacity: 16 * 1024 ** 3,
            speed: 6000,
            memoryType: 34
        },
        {
            manufacturer: 'Kingston',
            partNumber: 'KF560C36',
            capacity: 16 * 1024 ** 3,
            speed: 6000,
            memoryType: 34
        },
        {
            manufacturer: 'Crucial',
            partNumber: 'CT32G4DFD832A',
            capacity: 32 * 1024 ** 3,
            speed: 3200,
            memoryType: 26
        }
    ]);
    assert.equal(mixed.model, 'Kingston KF560C36 ×2 + Crucial CT32G4DFD832A');
    assert.match(mixed.modelDetail, /DDR4-3200/);
});

test('disk media classification separates SSD, HDD and removable', () => {
    assert.equal(hardware.classifyMediaType('SSD', 'NVMe'), 'ssd');
    assert.equal(hardware.classifyMediaType('HDD', 'SATA'), 'hdd');
    assert.equal(hardware.classifyMediaType('Unspecified', 'USB'), 'removable');
    assert.equal(hardware.classifyMediaType('', 'NVMe'), 'ssd');
    assert.equal(hardware.classifyMediaType('', 'SATA'), null);
    assert.equal(hardware.classifyMediaType(null, null), null);
});

test('inventory parser normalises single-object CIM output', () => {
    const raw =
        '\uFEFF' +
        JSON.stringify({
            memory: {
                manufacturer: 'A-DATA',
                partNumber: 'AX5U6400C3232G-DB500G',
                capacity: 34359738368,
                speed: 6400,
                memoryType: 34
            },
            disks: { letter: 'c:', model: 'Samsung SSD 9100 PRO 2TB', mediaType: 'SSD', busType: 'NVMe' }
        });
    const parsed = hardware.parseInventoryOutput(raw);
    assert.equal(parsed.memory.length, 1);
    assert.equal(parsed.memory[0].partNumber, 'AX5U6400C3232G-DB500G');
    assert.deepEqual(parsed.disks['C:'], {
        model: 'Samsung SSD 9100 PRO 2TB',
        busType: 'NVMe',
        mediaType: 'ssd'
    });
    assert.deepEqual(hardware.parseInventoryOutput('not json'), { memory: [], disks: {}, gpus: [] });
    assert.deepEqual(hardware.parseInventoryOutput(''), { memory: [], disks: {}, gpus: [] });
});

test('annotateDisks merges media and model by drive letter', () => {
    const disks = [
        { path: 'C:', used: 1, total: 10, percent: 10 },
        { path: 'Z:', used: 2, total: 10, percent: 20 }
    ];
    const merged = hardware.annotateDisks(disks, {
        memory: [],
        disks: {
            'C:': { model: 'Samsung SSD 9100 PRO 2TB', busType: 'NVMe', mediaType: 'ssd' },
            'E:': { model: 'WDC WD40EZAX', busType: 'SATA', mediaType: 'hdd' }
        }
    });
    assert.equal(merged[0].mediaType, 'ssd');
    assert.equal(merged[0].model, 'Samsung SSD 9100 PRO 2TB');
    assert.equal(merged[1].mediaType, undefined);
    assert.equal(merged[1].model, undefined);
});

test(
    'inventory query returns memory models and disk media on Windows',
    { skip: process.platform !== 'win32' },
    async () => {
        const inventory = await hardware.inventoryInfo();
        assert.ok(Array.isArray(inventory.memory));
        assert.ok(inventory.disks && typeof inventory.disks === 'object');
        assert.ok(Array.isArray(inventory.gpus));
        for (const [letter, disk] of Object.entries(inventory.disks)) {
            assert.match(letter, /^[A-Z]:$/);
            assert.ok([null, 'ssd', 'hdd', 'removable'].includes(disk.mediaType));
        }
        const memory = hardware.memoryWithModules(hardware.memoryInfo(), inventory);
        assert.ok(memory.total > 0);
        assert.ok(memory.model === null || typeof memory.model === 'string');
    }
);

test('nvidia-smi parser enumerates every GPU and tolerates N/A fields', () => {
    const gpus = hardware.parseSmiGpus(
        [
            'NVIDIA GeForce RTX 4090, 3858, 24564, 34.08, 18.37, 621.47',
            'NVIDIA GeForce RTX 3060, 1024, 12288, [N/A], [N/A], 560.94',
            'garbage'
        ].join('\n')
    );
    assert.equal(gpus.length, 2);
    assert.equal(gpus[0].vendor, 'nvidia');
    assert.equal(gpus[0].live, true);
    assert.equal(gpus[0].percent, 15.7);
    assert.equal(gpus[0].temperature, 34.08);
    assert.equal(gpus[0].driver, '621.47');
    assert.equal(gpus[1].temperature, null);
    assert.equal(gpus[1].power, null);
    assert.deepEqual(hardware.parseSmiGpus(''), []);
});

test('CIM normalization keeps AMD / Intel adapters and drops virtual displays', () => {
    const gpus = hardware.normalizeCimGpus([
        {
            name: 'NVIDIA GeForce RTX 4090',
            vendor: 'NVIDIA',
            vram: 25757220864,
            driver: '32.0.16.2147',
            pnpId: 'PCI\\VEN_10DE&DEV_2684'
        },
        {
            name: 'AMD Radeon RX 7900 XTX',
            vendor: 'Advanced Micro Devices, Inc.',
            vram: 17163091968,
            driver: '31.0.1',
            pnpId: 'PCI\\VEN_1002&DEV_744C'
        },
        {
            name: 'Intel(R) Arc(TM) A770 Graphics',
            vendor: 'Intel Corporation',
            vram: 8589934592,
            driver: '31.0.101',
            pnpId: 'PCI\\VEN_8086&DEV_56A0'
        },
        {
            name: 'GameViewer Virtual Display Adapter',
            vendor: 'GameViewer',
            vram: 0,
            driver: '1.0',
            pnpId: 'ROOT\\DISPLAY\\0000'
        },
        {
            name: 'Microsoft Basic Display Adapter',
            vendor: 'Microsoft',
            vram: 0,
            driver: '10.0',
            pnpId: 'PCI\\VEN_1414&DEV_008C'
        }
    ]);
    assert.equal(gpus.length, 3);
    assert.deepEqual(
        gpus.map((g) => g.vendor),
        ['nvidia', 'amd', 'intel']
    );
    assert.equal(gpus[1].total, 17163091968);
    assert.equal(gpus[1].shortName, 'RX 7900 XTX');
    assert.equal(gpus[1].percent, null);
    assert.equal(gpus[1].live, false);
    assert.deepEqual(hardware.normalizeCimGpus(null), []);
});

test('mergeGpus keeps live NVIDIA rows and adds CIM AMD / Intel without duplicates', () => {
    const smi = hardware.parseSmiGpus('NVIDIA GeForce RTX 4090, 3858, 24564, 34.08, 18.37, 621.47');
    const cim = hardware.normalizeCimGpus([
        {
            name: 'NVIDIA GeForce RTX 4090',
            vendor: 'NVIDIA',
            vram: 25757220864,
            driver: '32.0',
            pnpId: 'PCI\\VEN_10DE&DEV_2684'
        },
        {
            name: 'AMD Radeon(TM) Graphics',
            vendor: 'Advanced Micro Devices, Inc.',
            vram: 2147483648,
            driver: '31.0',
            pnpId: 'PCI\\VEN_1002&DEV_13C0'
        },
        {
            name: 'Intel(R) UHD Graphics 770',
            vendor: 'Intel Corporation',
            vram: 0,
            driver: '31.0',
            pnpId: 'PCI\\VEN_8086&DEV_4680'
        }
    ]);
    const merged = hardware.mergeGpus(smi, cim);
    assert.equal(merged.length, 3);
    assert.equal(merged[0].live, true);
    assert.equal(merged[1].vendor, 'amd');
    assert.equal(merged[2].vendor, 'intel');
    assert.equal(merged[2].total, null);
    // Without nvidia-smi the CIM NVIDIA card still shows up as a static entry.
    assert.equal(hardware.mergeGpus([], cim).length, 3);
});

test('pytorch info returns reservations for every device in system_stats', async (t) => {
    const server = await mockServer({
        devices: [
            { index: 0, vram_total: 25757220864, torch_vram_total: 2147483648 },
            { index: 1, vram_total: 12884901888, torch_vram_total: 1073741824 }
        ]
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const result = await hardware.pytorchInfo(server.address().port);
    assert.equal(result.devices.length, 2);
    assert.equal(result.devices[0].index, 0);
    assert.equal(result.devices[1].reserved, 1073741824);
});

test('commit timestamps format as local YYYY-MM-DD HH:mm', () => {
    const iso = '2026-12-22T15:09:13-05:00';
    const date = new Date(iso);
    const pad = (value) => String(value).padStart(2, '0');
    const expected = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    assert.strictEqual(hardware.formatCommitTime(iso), expected);
    assert.strictEqual(hardware.formatCommitTime(null), null);
    assert.strictEqual(hardware.formatCommitTime(''), null);
    assert.strictEqual(hardware.formatCommitTime('not-a-date'), null);
});

test('runtimeCacheTtlMs uses short retry TTL when interpreter is missing or probe failed', () => {
    assert.strictEqual(hardware.runtimeCacheTtlMs({ python: '3.12.7' }, true), 5 * 60 * 1000);
    assert.strictEqual(hardware.runtimeCacheTtlMs({ python: null }, true), 15 * 1000);
    assert.strictEqual(hardware.runtimeCacheTtlMs({ python: null }, false), 15 * 1000);
});

test('runtimeInfo cache is keyed by comfyDir so switching environments re-probes', async (t) => {
    const fs = require('fs');
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-runtime-cache-'));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    const makeEnv = (name, version) => {
        const root = path.join(base, name);
        fs.mkdirSync(path.join(root, 'ComfyUI'), { recursive: true });
        fs.writeFileSync(
            path.join(root, 'ComfyUI', 'comfyui_version.py'),
            `__version__ = "${version}"\n`,
            'utf8'
        );
        return root;
    };
    const envA = makeEnv('envA', '1.0.1');
    const envB = makeEnv('envB', '2.0.2');
    assert.notStrictEqual(hardware.runtimeCacheKey(envA), hardware.runtimeCacheKey(envB));

    const first = await hardware.runtimeInfo(envA);
    assert.strictEqual(first.kernel, '1.0.1');

    // Immediately probing a different install must not reuse envA's cached runtime.
    const second = await hardware.runtimeInfo(envB);
    assert.strictEqual(second.kernel, '2.0.2');

    // Same dir again still hits the cache (same object contents).
    const again = await hardware.runtimeInfo(envB);
    assert.strictEqual(again.kernel, '2.0.2');
});

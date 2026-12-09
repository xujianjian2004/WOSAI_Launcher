'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const os = require('os');

const hardware = require('../electron/hardware-stats.cjs');

function mockServer(payload, status = 200) {
  return new Promise(resolve => {
    const server = http.createServer((request, response) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(payload));
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('pytorch reservation is read from ComfyUI system_stats', async t => {
  const server = await mockServer({
    devices: [{ name: 'cuda:0', type: 'cuda', index: 0, vram_total: 25757220864, vram_free: 20000000000, torch_vram_total: 2684354560, torch_vram_free: 23072866304 }]
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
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

test('pytorch info ignores responses without a device list', async t => {
  const server = await mockServer({ devices: [] });
  t.after(() => new Promise(resolve => server.close(resolve)));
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

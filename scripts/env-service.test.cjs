'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

const env = require('../electron/env-service.cjs');

test('pip freeze parsing keeps plain, pinned and url installs', () => {
  const output = [
    '# comment line',
    '-r other-requirements.txt',
    'absl-py==2.5.1',
    'torch==2.8.0+cu128',
    'requests @ file:///C:/wheels/requests-2.33.1-py3-none-any.whl',
    'blake3 @ https://example.invalid/blake3-1.0.8-cp313-cp313-win_amd64.whl#sha256=deadbeef',
    'groundingdino @ git+https://github.com/IDEA-Research/GroundingDINO.git@0e6f9e4#egg=groundingdino',
    'localpkg'
  ].join('\n');

  const packages = env.parseFreeze(output);
  const byName = Object.fromEntries(packages.map(p => [p.name, p.version]));

  assert.equal(packages.some(p => p.name.startsWith('#')), false);
  assert.equal(packages.some(p => p.name === '-r'), false);
  assert.equal(byName['absl-py'], '2.5.1');
  assert.equal(byName.torch, '2.8.0+cu128');
  assert.equal(byName.requests, '2.33.1');
  assert.equal(byName.blake3, '1.0.8');
  assert.equal(byName.groundingdino, '');
  assert.equal(byName.localpkg, '');
  // sorted by name, case-insensitive
  assert.deepEqual(packages.map(p => p.name), [...packages.map(p => p.name)].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
});

test('version extraction understands wheel and sdist file names', () => {
  assert.equal(env.versionFromUrl('https://x/y/requests-2.33.1-py3-none-any.whl'), '2.33.1');
  assert.equal(env.versionFromUrl('file:///C:/a/numpy-2.1.0.tar.gz'), '2.1.0');
  assert.equal(env.versionFromUrl('https://x/y/av-17.0.2-cp311-abi3-win_amd64.whl#sha256=1'), '17.0.2');
  assert.equal(env.versionFromUrl('https://x/y/torch-2.8.0+cu128-cp312-cp312-win_amd64.whl'), '2.8.0+cu128');
  assert.equal(env.versionFromUrl(''), '');
  assert.equal(env.versionFromUrl('https://x/y/audiotools-master.zip'), '');
});

test('mirror latency reports milliseconds for reachable indexes and null otherwise', async t => {
  const server = http.createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' });
    response.end('<html></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/simple/`;

  const latency = await env.mirrorLatency([url, 'http://127.0.0.1:1/simple/']);
  assert.equal(typeof latency[url], 'number');
  assert.ok(latency[url] >= 0);
  assert.equal(latency['http://127.0.0.1:1/simple/'], null);
});

test('a broken interpreter is reported instead of throwing', async () => {
  // node does not understand `-m pip freeze`, which exercises the failure path.
  const result = await env.collectPackages({ pythonExe: process.execPath });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'FREEZE_FAILED');
  assert.deepEqual(result.packages, []);
});

test('a missing interpreter is rejected up front', async () => {
  const result = await env.collectPackages({ pythonExe: '' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'MISSING_PYTHON');
});

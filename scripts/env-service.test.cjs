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
    const byName = Object.fromEntries(packages.map((p) => [p.name, p.version]));

    assert.equal(
        packages.some((p) => p.name.startsWith('#')),
        false
    );
    assert.equal(
        packages.some((p) => p.name === '-r'),
        false
    );
    assert.equal(byName['absl-py'], '2.5.1');
    assert.equal(byName.torch, '2.8.0+cu128');
    assert.equal(byName.requests, '2.33.1');
    assert.equal(byName.blake3, '1.0.8');
    assert.equal(byName.groundingdino, '');
    assert.equal(byName.localpkg, '');
    // sorted by name, case-insensitive
    assert.deepEqual(
        packages.map((p) => p.name),
        [...packages.map((p) => p.name)].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
    );
});

test('exported requirements drop local file:// wheel suffixes', () => {
    const output = [
        'absl-py==2.5.1',
        'sageattention @ file:///D:/%E7%8E%AF%E5%A2%83/sageattention-2.2.0-cp310-abi3-win_amd64.whl#sha256=abc',
        'llama_cpp_python @ file:///C:/wheels/llama_cpp_python-0.3.4-cp310-cp310-win_amd64.whl',
        'flash_attn @ file:///D:/wheels/flash_attn-2.7.4.post1-cp310-cp310-win_amd64.whl#sha256=def',
        'marker_pkg @ file:///D:/wheels/marker_pkg-1.0-py3-none-any.whl ; python_version >= "3.10"',
        '-e file:///D:/src/local_pkg#egg=local_pkg',
        'torch @ https://example.invalid/torch-2.8.0%2Bcu128-cp310-cp310-win_amd64.whl'
    ].join('\r\n');
    assert.equal(
        env.exportRequirements(output),
        [
            'absl-py==2.5.1',
            'sageattention',
            'llama_cpp_python',
            'flash_attn',
            'marker_pkg',
            'local_pkg',
            'torch @ https://example.invalid/torch-2.8.0%2Bcu128-cp310-cp310-win_amd64.whl'
        ].join('\n')
    );
});

test('version extraction understands wheel and sdist file names', () => {
    assert.equal(env.versionFromUrl('https://x/y/requests-2.33.1-py3-none-any.whl'), '2.33.1');
    assert.equal(env.versionFromUrl('file:///C:/a/numpy-2.1.0.tar.gz'), '2.1.0');
    assert.equal(env.versionFromUrl('https://x/y/av-17.0.2-cp311-abi3-win_amd64.whl#sha256=1'), '17.0.2');
    assert.equal(
        env.versionFromUrl('https://x/y/torch-2.8.0+cu128-cp312-cp312-win_amd64.whl'),
        '2.8.0+cu128'
    );
    assert.equal(env.versionFromUrl(''), '');
    assert.equal(env.versionFromUrl('https://x/y/audiotools-master.zip'), '');
});

test('mirror latency reports milliseconds for reachable indexes and null otherwise', async (t) => {
    const server = http.createServer((request, response) => {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end('<html></html>');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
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

test('package specs and names are validated before reaching pip', () => {
    assert.equal(env.validateSpec('numpy'), 'numpy');
    assert.equal(env.validateSpec('numpy==2.1.0'), 'numpy==2.1.0');
    assert.equal(env.validateSpec('torch>=2.6,<3'), 'torch>=2.6,<3');
    assert.equal(env.validateSpec('opencv-python[contrib]'), 'opencv-python[contrib]');
    assert.equal(env.validateSpec('numpy; rm -rf /'), '');
    assert.equal(env.validateSpec('numpy && calc'), '');
    assert.equal(env.validateSpec(''), '');

    assert.equal(env.validateName('numpy'), 'numpy');
    assert.equal(env.validateName('../evil'), '');
    assert.equal(env.validateName('a b'), '');
});

test('only https index urls are passed to pip', () => {
    assert.deepEqual(env.indexArgs('https://mirrors.aliyun.com/pypi/simple/'), [
        '-i',
        'https://mirrors.aliyun.com/pypi/simple/'
    ]);
    assert.deepEqual(env.indexArgs('http://insecure.local/simple/'), []);
    assert.deepEqual(env.indexArgs('javascript:alert(1)'), []);
    assert.deepEqual(env.indexArgs(''), []);
});

test('pip arguments never repeat the interpreter', () => {
    const args = env.pipArgs('install', ['numpy==2.1.0'], 'https://mirrors.aliyun.com/pypi/simple/');
    assert.deepEqual(args, [
        '-m',
        'pip',
        'install',
        '--disable-pip-version-check',
        'numpy==2.1.0',
        '-i',
        'https://mirrors.aliyun.com/pypi/simple/'
    ]);
    assert.equal(args.includes('python.exe'), false);
});

test('pip check output is parsed into conflict lines', () => {
    assert.deepEqual(env.parseCheck('No broken requirements found.'), []);
    const conflicts = env.parseCheck(
        [
            'qwen-tts 0.1.1 requires gradio, which is not installed.',
            '',
            'qwen-tts 0.1.1 has requirement accelerate==1.12.0, but you have accelerate 1.16.0.'
        ].join('\n')
    );
    assert.equal(conflicts.length, 2);
    assert.match(conflicts[0], /gradio/);
});

test('versions are ordered newest first', () => {
    const sorted = env.sortVersions(['2.0.0', '10.0.0', '2.1.0rc1', '1.9.9', '2.0.0.post1']);
    assert.equal(sorted[0], '10.0.0');
    assert.equal(sorted[sorted.length - 1], '1.9.9');
    assert.ok(sorted.indexOf('2.1.0rc1') < sorted.indexOf('2.0.0'));
});

test('needsOfficialFallback fires only on mirror-lag signatures', () => {
    const mirror = 'https://pypi.tuna.tsinghua.edu.cn/simple';
    assert.ok(
        env.needsOfficialFallback('ERROR: No matching distribution found for mie-craft>=0.2.0', mirror)
    );
    assert.ok(
        env.needsOfficialFallback(
            'ERROR: Could not find a version that satisfies the requirement foo==9.9.9',
            mirror
        )
    );
    // Not a missing-package failure: never retry against the origin.
    assert.ok(!env.needsOfficialFallback('OSError [WinError 5] 拒绝访问 cv2.pyd', mirror));
    assert.ok(!env.needsOfficialFallback('error: subprocess-exit-error building wheel', mirror));
    // No mirror configured, or the mirror IS pypi.org: nothing to fall back to.
    assert.ok(!env.needsOfficialFallback('No matching distribution found for x', ''));
    assert.ok(!env.needsOfficialFallback('No matching distribution found for x', 'https://pypi.org/simple'));
    assert.strictEqual(env.OFFICIAL_PYPI_INDEX, 'https://pypi.org/simple');
});

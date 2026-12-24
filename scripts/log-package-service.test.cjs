const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const service = require('../electron/log-package-service.cjs');

function tempDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-report-test-'));
}

test('sanitizeSettings strips tokens, passwords, secrets and credentialed proxy URLs', () => {
    const sanitized = service.sanitizeSettings({
        comfyDir: 'D:\\ComfyUI',
        githubToken: 'ghp_secret',
        hfToken: 'hf_secret',
        somePassword: 'pw',
        clientSecret: 'sec',
        proxyUrl: 'http://user:pass@127.0.0.1:7890',
        pypiMirrorUrl: 'https://pypi.tuna.tsinghua.edu.cn/simple',
        activeEnvId: 'env-1'
    });
    assert.strictEqual(sanitized.comfyDir, 'D:\\ComfyUI');
    assert.strictEqual(sanitized.pypiMirrorUrl, 'https://pypi.tuna.tsinghua.edu.cn/simple');
    assert.strictEqual(sanitized.activeEnvId, 'env-1');
    assert.ok(!('githubToken' in sanitized));
    assert.ok(!('hfToken' in sanitized));
    assert.ok(!('somePassword' in sanitized));
    assert.ok(!('clientSecret' in sanitized));
    assert.ok(!('proxyUrl' in sanitized));
});

test('sanitizeSettings keeps a plain proxy URL without embedded credentials', () => {
    const out = service.sanitizeSettings({ proxyUrl: 'http://127.0.0.1:7890', useProxy: true });
    assert.strictEqual(out.proxyUrl, 'http://127.0.0.1:7890');
    assert.strictEqual(out.useProxy, true);
});

test('sanitizeSettings tolerates null/undefined input', () => {
    assert.deepStrictEqual(service.sanitizeSettings(null), {});
    assert.deepStrictEqual(service.sanitizeSettings(undefined), {});
});

test('collectFile writes UTF-8 content and reports success', async () => {
    const dir = tempDir();
    try {
        const target = path.join(dir, 'diagnostics.json');
        const ok = await service.collectFile(target, '{"ok":true}');
        assert.strictEqual(ok, true);
        assert.strictEqual(fs.readFileSync(target, 'utf8'), '{"ok":true}');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('collectFile returns false instead of throwing on an unwritable path', async () => {
    const dir = tempDir();
    try {
        const target = path.join(dir, 'no-such-dir', 'nested', 'file.txt');
        const ok = await service.collectFile(target, 'content');
        assert.strictEqual(ok, false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('platformInfo returns a non-fatal platform summary', () => {
    const info = service.platformInfo();
    assert.strictEqual(info.platform, process.platform);
    assert.strictEqual(info.arch, process.arch);
    assert.strictEqual(info.node, process.version);
    assert.ok(Array.isArray(info.cpus));
    assert.ok(typeof info.totalMemGB === 'number' && info.totalMemGB > 0);
    assert.ok(typeof info.freeMemGB === 'number' && info.freeMemGB >= 0);
    assert.strictEqual(typeof info.release, 'string');
    assert.strictEqual(typeof info.electron, 'string');
});

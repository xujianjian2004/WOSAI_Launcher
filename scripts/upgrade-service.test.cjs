'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const upgrade = require('../electron/upgrade-service.cjs');

test('rollbackPlan matches the phase that failed', () => {
    assert.deepStrictEqual(upgrade.rollbackPlan('backup'), {
        git: false,
        pip: false,
        note: '失败发生在备份阶段，未修改环境，无需回滚'
    });
    const git = upgrade.rollbackPlan('git');
    assert.strictEqual(git.git, true);
    assert.strictEqual(git.pip, false);
    const pip = upgrade.rollbackPlan('pip');
    assert.strictEqual(pip.git, true);
    assert.strictEqual(pip.pip, true);
});

test('source sync protects the user-shaped directories and takes source files', () => {
    for (const dir of ['.git', 'custom_nodes', 'models', 'input', 'output', 'user', '.venv']) {
        assert.ok(upgrade.PROTECTED_TOPLEVEL.has(dir), `${dir} must be protected`);
    }
    assert.ok(upgrade.SYNC_INCLUDE.test('main.py'));
    assert.ok(upgrade.SYNC_INCLUDE.test('comfy_extras/nodes.json'));
    assert.ok(!upgrade.SYNC_INCLUDE.test('weights.safetensors'));
    assert.ok(!upgrade.SYNC_INCLUDE.test('compiled.so'));
});

test('frontend pin args target exactly one pinned package through pipArgs', () => {
    const args = upgrade.frontendPinArgs('1.13.10', '');
    assert.ok(args.includes('-m') && args.includes('pip') && args.includes('install'));
    assert.ok(args.includes('comfyui-frontend-package==1.13.10'));
});

test('frontend history dedups, caps at 10 and survives round-trips', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-fe-'));
    try {
        for (const v of ['1.13.9', '1.13.10', '1.13.9']) upgrade.pushFrontendHistory(dir, v);
        assert.deepStrictEqual(upgrade.readFrontendHistory(dir), ['1.13.9', '1.13.10']);
        for (let i = 0; i < 14; i += 1) upgrade.pushFrontendHistory(dir, `1.14.${i}`);
        const list = upgrade.readFrontendHistory(dir);
        assert.strictEqual(list.length, 10);
        assert.strictEqual(list[0], '1.14.13');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

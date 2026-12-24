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

function makeUpgradeFixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-upg-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const comfyDir = path.join(root, 'pack');
    const repo = path.join(comfyDir, 'ComfyUI');
    const launcherDir = path.join(root, 'launcher');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'requirements.txt'), 'torch==2.5.0\n', 'utf8');
    return { comfyDir, repo, launcherDir };
}

test('isValidRef rejects option injection, pathspec separators and junk refs', () => {
    for (const ok of ['v0.3.10', 'master', '0'.repeat(40), 'feature/foo-1.2', 'v1.0.0_rc1']) {
        assert.strictEqual(upgrade.isValidRef(ok), true, `${ok} should be valid`);
    }
    for (const bad of [
        '-f',
        '--force',
        '-b',
        'master --force',
        '../escape',
        'a..b',
        'foo/',
        '.lock',
        'x.lock',
        ' leading',
        '',
        null
    ]) {
        assert.strictEqual(upgrade.isValidRef(bad), false, `${String(bad)} must be rejected`);
    }
});

test('upgradeInPlace restores BOTH commit and pip snapshot when pip fails mid-install', async (t) => {
    const { comfyDir, repo, launcherDir } = makeUpgradeFixture(t);
    const manifestReq = path.join(repo, 'requirements.txt');
    const calls = [];

    const runImpl = async (cmd, args) => {
        calls.push(args);
        if (args.includes('rev-parse')) return 'cafebabe123456\n';
        if (args.includes('freeze')) return 'torch==2.4.0\nnumpy==1.26.0\n';
        if (args.includes('checkout') && args[args.indexOf('checkout') + 1] === 'v9.9.9') {
            return '';
        }
        // New kernel's requirements install fails halfway after mutating packages.
        if (args.includes('install') && args.includes(manifestReq)) {
            throw new Error('pip network failure halfway');
        }
        // Rollback install from the frozen snapshot.
        if (args.includes('install')) return '';
        return '';
    };

    const result = await upgrade.upgradeInPlace({
        comfyDir,
        gitExe: 'git.exe',
        pythonExe: 'python.exe',
        ref: 'v9.9.9',
        launcherDir,
        runImpl
    });

    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.phase, 'pip');
    assert.deepStrictEqual(
        { attempted: result.rollback.attempted, gitOk: result.rollback.gitOk, pipOk: result.rollback.pipOk },
        { attempted: true, gitOk: true, pipOk: true }
    );
    assert.strictEqual(result.rollback.note, '已回滚内核提交并恢复依赖快照');

    // Rollback checkout returns to the backed-up commit and snapshot restore ran.
    assert.ok(
        calls.some((args) => args.includes('checkout') && args.includes('cafebabe123456')),
        'old commit must be checked out during rollback'
    );
    assert.ok(fs.existsSync(result.manifest), 'freeze manifest written during backup must exist');
    assert.strictEqual(fs.readFileSync(result.manifest, 'utf8'), 'torch==2.4.0\nnumpy==1.26.0\n');
    assert.ok(
        calls.some((args) => args.includes('install') && args.includes(result.manifest)),
        'pip rollback must install from the frozen requirements snapshot'
    );
});

test('upgradeInPlace still restores pip snapshot when git rollback fails', async (t) => {
    const { comfyDir, launcherDir } = makeUpgradeFixture(t);
    const repoReq = path.join(comfyDir, 'ComfyUI', 'requirements.txt');
    let pipRestoreRan = false;

    const runImpl = async (cmd, args) => {
        if (args.includes('rev-parse')) return 'abc12345\n';
        if (args.includes('freeze')) return 'numpy==1.0.0\n';
        if (args.includes('checkout')) {
            const target = args[args.indexOf('checkout') + 1];
            if (target === 'abc12345') throw new Error('git index.lock busy');
            return '';
        }
        if (args.includes('install') && args.includes(repoReq)) throw new Error('pip failed');
        if (args.includes('install')) pipRestoreRan = true;
        return '';
    };

    const result = await upgrade.upgradeInPlace({
        comfyDir,
        gitExe: 'git.exe',
        pythonExe: 'python.exe',
        ref: 'v1.0.0',
        launcherDir,
        runImpl
    });

    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.rollback.gitOk, false);
    assert.strictEqual(result.rollback.pipOk, true);
    assert.strictEqual(pipRestoreRan, true, 'pip restore must run even if git rollback throws');
    assert.match(result.rollback.note, /内核回滚失败/);
});

test('upgradeInPlace does not run pip restore when failure happened before pip started', async (t) => {
    const { comfyDir, launcherDir } = makeUpgradeFixture(t);
    let pipInstallRan = false;
    const runImpl = async (cmd, args) => {
        if (args.includes('rev-parse')) return 'abc12345\n';
        if (args.includes('freeze')) return 'numpy==1.0.0\n';
        if (args.includes('checkout')) {
            const target = args[args.indexOf('checkout') + 1];
            if (target !== 'abc12345') throw new Error('checkout failed');
            return '';
        }
        if (args.includes('install')) pipInstallRan = true;
        return '';
    };

    const result = await upgrade.upgradeInPlace({
        comfyDir,
        gitExe: 'git.exe',
        pythonExe: 'python.exe',
        ref: 'v1.0.0',
        launcherDir,
        runImpl
    });

    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.phase, 'git');
    assert.strictEqual(result.rollback.pipOk, false);
    assert.strictEqual(pipInstallRan, false, 'pip restore must not run when pip never started');
});

test('upgradeInPlace rejects unsafe refs before running any git/pip command', async (t) => {
    const { comfyDir, launcherDir } = makeUpgradeFixture(t);
    for (const ref of ['-f', '--orphan', 'a b', '../x']) {
        let calls = 0;
        await assert.rejects(
            upgrade.upgradeInPlace({
                comfyDir,
                gitExe: 'git.exe',
                pythonExe: 'python.exe',
                ref,
                launcherDir,
                runImpl: async () => {
                    calls += 1;
                    return '';
                }
            }),
            (error) => error && error.code === 'BAD_REF'
        );
        assert.strictEqual(calls, 0, `ref ${ref} must be rejected before executing git`);
    }
});

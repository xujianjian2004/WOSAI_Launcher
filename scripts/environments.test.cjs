'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const envs = require('../electron/environments.cjs');

test('legacy single install migrates into one active environment', () => {
    const legacy = {
        comfyDir: 'D:\\ComfyA',
        pythonPath: 'D:\\ComfyA\\python_embeded\\python.exe',
        gitPath: ''
    };
    const n = envs.normalize(legacy);
    assert.equal(n.environments.length, 1);
    assert.equal(n.activeEnvId, 'default');
    assert.equal(n.environments[0].comfyDir, 'D:\\ComfyA');
});

test('expandActive surfaces the active env paths to the top level', () => {
    const settings = {
        comfyDir: '',
        pythonPath: '',
        environments: [
            { id: 'a', name: 'A', comfyDir: 'D:\\A', pythonPath: 'pa', gitPath: '' },
            { id: 'b', name: 'B', comfyDir: 'D:\\B', pythonPath: 'pb', gitPath: '' }
        ],
        activeEnvId: 'b'
    };
    const e = envs.expandActive(settings);
    assert.equal(e.comfyDir, 'D:\\B');
    assert.equal(e.pythonPath, 'pb');
});

test('switching active changes every resolver input via expandActive', () => {
    const base = {
        environments: [
            { id: 'a', name: 'A', comfyDir: 'D:\\A' },
            { id: 'b', name: 'B', comfyDir: 'D:\\B' }
        ],
        activeEnvId: 'a'
    };
    assert.equal(envs.expandActive(base).comfyDir, 'D:\\A');
    const switched = envs.setActive(base, 'b');
    assert.equal(switched.activeEnvId, 'b');
    assert.equal(envs.expandActive(switched).comfyDir, 'D:\\B');
});

test('collapseActive writes top-level edits back into the active env', () => {
    const settings = {
        comfyDir: 'D:\\Edited',
        pythonPath: 'edited',
        environments: [
            { id: 'a', name: 'A', comfyDir: 'D:\\A', pythonPath: 'pa' },
            { id: 'b', name: 'B', comfyDir: 'D:\\B', pythonPath: 'pb' }
        ],
        activeEnvId: 'b'
    };
    const collapsed = envs.collapseActive(settings);
    const b = collapsed.environments.find((e) => e.id === 'b');
    assert.equal(b.comfyDir, 'D:\\Edited');
    assert.equal(b.pythonPath, 'edited');
    // untouched env keeps its own values
    assert.equal(collapsed.environments.find((e) => e.id === 'a').comfyDir, 'D:\\A');
});

test('normalize then expand is idempotent', () => {
    const first = envs.expandActive({ comfyDir: 'D:\\X', pythonPath: 'px' });
    const second = envs.expandActive(first);
    assert.equal(first.comfyDir, second.comfyDir);
    assert.equal(first.activeEnvId, second.activeEnvId);
    assert.deepEqual(
        JSON.parse(JSON.stringify(first.environments)),
        JSON.parse(JSON.stringify(second.environments))
    );
});

test('addEnvironment appends without auto-switching active', () => {
    const base = {
        comfyDir: 'D:\\A',
        environments: [{ id: 'a', name: 'A', comfyDir: 'D:\\A' }],
        activeEnvId: 'a'
    };
    const added = envs.addEnvironment(base, { id: 'b', name: 'B', comfyDir: 'D:\\B' }, () => 'b');
    assert.equal(added.environments.length, 2);
    assert.equal(added.activeEnvId, 'a'); // still on the old one
});

test('removeEnvironment keeps at least one and re-points active', () => {
    const base = {
        environments: [
            { id: 'a', name: 'A' },
            { id: 'b', name: 'B' }
        ],
        activeEnvId: 'b'
    };
    const after = envs.removeEnvironment(base, 'b');
    assert.equal(after.environments.length, 1);
    assert.equal(after.activeEnvId, 'a');

    const lone = envs.removeEnvironment({ environments: [{ id: 'a', name: 'A' }], activeEnvId: 'a' }, 'a');
    assert.equal(lone.environments.length, 1, 'never removes the last environment');
});

test('setActive ignores unknown ids', () => {
    const base = { environments: [{ id: 'a', name: 'A' }], activeEnvId: 'a' };
    assert.equal(envs.setActive(base, 'ghost').activeEnvId, 'a');
});

test('renameEnvironment updates only the target and bounds length', () => {
    const base = {
        environments: [
            { id: 'a', name: 'A' },
            { id: 'b', name: 'B' }
        ],
        activeEnvId: 'a'
    };
    const renamed = envs.renameEnvironment(base, 'a', '绘世 9.9');
    assert.equal(renamed.environments.find((e) => e.id === 'a').name, '绘世 9.9');
    assert.equal(renamed.environments.find((e) => e.id === 'b').name, 'B');
});

test('malformed entries (no id) are dropped during normalize', () => {
    const base = { environments: [{ name: 'no-id' }, { id: 'ok', name: 'OK' }], comfyDir: 'D:\\z' };
    const n = envs.normalize(base);
    assert.deepEqual(
        n.environments.map((e) => e.id),
        ['ok']
    );
});

// ── write-path contracts (regressions found in review) ──────────────────────

test('collapseActive routes top-level path edits into the active env (install flow)', () => {
    // Mirrors ipc/install.cjs persistInstallResult: getSettings() shape + new paths.
    const expanded = envs.expandActive({
        comfyDir: 'D:\\Old',
        pythonPath: 'old',
        gitPath: '',
        environments: [
            { id: 'default', name: '默认环境', comfyDir: 'D:\\Old', pythonPath: 'old', gitPath: '' }
        ],
        activeEnvId: 'default'
    });
    const afterInstall = { ...expanded, comfyDir: 'D:\\Fresh', pythonPath: 'D:\\Fresh\\python.exe' };
    const stored = envs.collapseActive(afterInstall);
    const active = stored.environments.find((e) => e.id === stored.activeEnvId);
    assert.equal(active.comfyDir, 'D:\\Fresh', 'install result must land in the active env');
    assert.equal(active.pythonPath, 'D:\\Fresh\\python.exe');
    // The whole point: reading it back through expandActive keeps the new paths.
    const reread = envs.expandActive(stored);
    assert.equal(reread.comfyDir, 'D:\\Fresh');
    assert.equal(reread.pythonPath, 'D:\\Fresh\\python.exe');
});

test('a partial payload without the roster keeps it when the carrier merges (save flow)', () => {
    // Mirrors ipc/settings.cjs: roster carried over from stored settings when the
    // renderer payload lacks it (bootstrap race).
    const stored = envs.expandActive({
        comfyDir: 'D:\\A',
        pythonPath: '',
        gitPath: '',
        environments: [
            { id: 'a', name: 'A', comfyDir: 'D:\\A', pythonPath: '', gitPath: '' },
            { id: 'b', name: 'B', comfyDir: 'D:\\B', pythonPath: '', gitPath: '' }
        ],
        activeEnvId: 'a'
    });
    const uiPayload = { comfyDir: 'D:\\A', pythonPath: '', customArgs: '--foo' }; // no environments
    const withRoster = {
        ...uiPayload,
        environments:
            Array.isArray(uiPayload.environments) && uiPayload.environments.length
                ? uiPayload.environments
                : stored.environments,
        activeEnvId: uiPayload.activeEnvId || stored.activeEnvId
    };
    const stored2 = envs.collapseActive(withRoster);
    assert.equal(stored2.environments.length, 2, 'roster survives a partial save');
    assert.equal(stored2.activeEnvId, 'a');
});

test('tidyWinPath collapses doubled backslashes and keeps UNC roots', () => {
    assert.equal(envs.tidyWinPath('D:\\\\Comfy-Desktop\\\\ComfyUI'), 'D:\\Comfy-Desktop\\ComfyUI');
    assert.equal(envs.tidyWinPath('\\\\server\\share\\x'), '\\\\server\\share\\x');
    assert.equal(envs.tidyWinPath('D:/mixed/keep\\x'), 'D:/mixed/keep\\x');
    assert.equal(envs.tidyWinPath(''), '');
    assert.equal(envs.tidyWinPath(42), '', 'non-string paths must never reach path.join/spawn');
});

test('normalize coerces non-string roster paths to empty strings', () => {
    const n = envs.normalize({
        environments: [{ id: 'a', name: 'A', comfyDir: 123, pythonPath: {}, gitPath: [] }],
        activeEnvId: 'a'
    });
    assert.equal(n.environments[0].comfyDir, '');
    assert.equal(n.environments[0].pythonPath, '');
    assert.equal(n.environments[0].gitPath, '');
});

test('normalize heals a config that stored double-escaped paths', () => {
    const dirty = {
        comfyDir: 'D:\\\\Comfy\\\\x',
        pythonPath: 'C:\\\\py\\\\python.exe',
        modelsPath: 'M:\\\\m'
    };
    const n = envs.normalize(dirty);
    assert.equal(n.comfyDir, 'D:\\Comfy\\x');
    assert.equal(n.environments[0].comfyDir, 'D:\\Comfy\\x');
    assert.equal(n.environments[0].pythonPath, 'C:\\py\\python.exe');
    assert.equal(n.modelsPath, 'M:\\m');
});

test('collapseActive sanitizes hand-typed top-level edits before persisting', () => {
    const base = envs.normalize({ comfyDir: 'D:\\a' });
    const edited = { ...base, comfyDir: 'D:\\\\a\\\\b' };
    const collapsed = envs.collapseActive(edited);
    assert.equal(collapsed.environments.find((e) => e.id === base.activeEnvId).comfyDir, 'D:\\a\\b');
});

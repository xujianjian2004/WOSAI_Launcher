'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fsSync = require('fs');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const nodes = require('../electron/custom-nodes-service.cjs');

async function fixture(t) {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'vlauncher-nodes-'));
    t.after(() => fs.rm(base, { recursive: true, force: true }));

    // Same layout for both the portable package and a Desktop install: the node
    // folder always lives at <root>/ComfyUI/custom_nodes.
    const root = path.join(base, 'ComfyUI-Installs', 'ComfyUI');
    const dir = path.join(root, 'ComfyUI', 'custom_nodes');
    await fs.mkdir(dir, { recursive: true });

    // A git-managed node.
    const gitNode = path.join(dir, 'ComfyUI-Impact-Pack');
    await fs.mkdir(path.join(gitNode, '.git'), { recursive: true });
    await fs.writeFile(path.join(gitNode, '__init__.py'), '', 'utf8');
    await fs.writeFile(path.join(gitNode, 'requirements.txt'), '', 'utf8');
    await fs.writeFile(
        path.join(gitNode, '.git', 'config'),
        '[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = https://github.com/ltdrdata/ComfyUI-Impact-Pack\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n',
        'utf8'
    );

    // A node that is switched off, and a plain (non-git) one.
    await fs.mkdir(path.join(dir, 'ComfyMath.disabled'), { recursive: true });
    await fs.mkdir(path.join(dir, 'my-local-node'), { recursive: true });
    await fs.mkdir(path.join(dir, '__pycache__'), { recursive: true });

    return { root, dir };
}

test('lists custom nodes with their enabled state and git remote', async (t) => {
    const { root } = await fixture(t);
    const result = await nodes.list({ comfyRoot: root, gitExe: '' });

    assert.equal(result.ok, true);
    assert.equal(result.dir, path.join(root, 'ComfyUI', 'custom_nodes'));

    const byName = Object.fromEntries(result.items.map((item) => [item.name, item]));
    assert.deepEqual(Object.keys(byName), ['ComfyMath', 'ComfyUI-Impact-Pack', 'my-local-node']);
    assert.equal(
        result.items.some((item) => item.name === '__pycache__'),
        false
    );

    assert.equal(byName['ComfyMath'].enabled, false);
    assert.equal(byName['ComfyMath'].dirName, 'ComfyMath.disabled');
    assert.equal(byName['ComfyUI-Impact-Pack'].enabled, true);
    assert.equal(byName['ComfyUI-Impact-Pack'].isGit, true);
    assert.equal(byName['ComfyUI-Impact-Pack'].remote, 'https://github.com/ltdrdata/ComfyUI-Impact-Pack');
    assert.equal(byName['ComfyUI-Impact-Pack'].hasRequirements, true);
    assert.equal(byName['my-local-node'].isGit, false);
    assert.equal(byName['my-local-node'].remote, '');
});

test('enable and disable use the .disabled suffix ComfyUI honours', async (t) => {
    const { root, dir } = await fixture(t);

    const disabled = nodes.setEnabled({ comfyRoot: root, dirName: 'ComfyUI-Impact-Pack', enabled: false });
    assert.equal(disabled.dirName, 'ComfyUI-Impact-Pack.disabled');
    assert.equal(fsSync.existsSync(path.join(dir, 'ComfyUI-Impact-Pack.disabled')), true);

    const enabled = nodes.setEnabled({
        comfyRoot: root,
        dirName: 'ComfyUI-Impact-Pack.disabled',
        enabled: true
    });
    assert.equal(enabled.dirName, 'ComfyUI-Impact-Pack');
    assert.equal(fsSync.existsSync(path.join(dir, 'ComfyUI-Impact-Pack')), true);

    // Turning on something already on is a no-op rather than an error.
    assert.deepEqual(nodes.setEnabled({ comfyRoot: root, dirName: 'my-local-node', enabled: true }), {
        ok: true,
        dirName: 'my-local-node'
    });
});

test('uninstall moves the folder into a recoverable trash directory', async (t) => {
    const { root, dir } = await fixture(t);
    const result = nodes.uninstall({ comfyRoot: root, dirName: 'my-local-node' });

    assert.equal(result.ok, true);
    assert.equal(fsSync.existsSync(path.join(dir, 'my-local-node')), false);
    assert.equal(fsSync.existsSync(result.trashPath), true);
    // Outside custom_nodes: ComfyUI must not scan an uninstalled extension.
    assert.ok(result.trashPath.startsWith(path.join(root, '.vlauncher-trash')));
    assert.equal(result.trashPath.startsWith(dir), false);

    // The trash directory itself is never reported as an extension.
    const listed = await nodes.list({ comfyRoot: root, gitExe: '' });
    assert.equal(
        listed.items.some((item) => item.name.includes('vlauncher-trash')),
        false
    );
});

test('a trash left inside custom_nodes by an older build is moved out', async (t) => {
    const { root, dir } = await fixture(t);
    const legacy = path.join(dir, '.vlauncher-trash', 'old-node-2026-01-01T00-00-00');
    fsSync.mkdirSync(legacy, { recursive: true });
    fsSync.writeFileSync(path.join(legacy, 'readme.txt'), 'kept', 'utf8');

    await nodes.list({ comfyRoot: root, gitExe: '' });

    assert.equal(fsSync.existsSync(path.join(dir, '.vlauncher-trash')), false);
    assert.equal(
        fsSync.readFileSync(
            path.join(root, '.vlauncher-trash', 'old-node-2026-01-01T00-00-00', 'readme.txt'),
            'utf8'
        ),
        'kept'
    );
});

test('node names cannot escape the custom_nodes folder', async (t) => {
    const { root } = await fixture(t);
    for (const name of ['..', '.', '../outside', 'sub/inner', 'sub\\inner', '']) {
        assert.throws(
            () => nodes.setEnabled({ comfyRoot: root, dirName: name, enabled: false }),
            /Invalid extension directory/
        );
    }
    assert.throws(
        () => nodes.uninstall({ comfyRoot: root, dirName: '../outside' }),
        /Invalid extension directory/
    );
});

test('a missing custom_nodes folder is reported instead of throwing', async (t) => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'vlauncher-nodes-empty-'));
    t.after(() => fs.rm(base, { recursive: true, force: true }));

    const result = await nodes.list({ comfyRoot: base, gitExe: '' });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'NO_CUSTOM_NODES_DIR');
    assert.deepEqual(result.items, []);
});

test('requirements.txt is parsed into comparable package names', () => {
    const parsed = nodes.parseRequirements(
        [
            '# everything below is optional',
            'numpy>=1.26',
            'pandas ',
            '-r other.txt',
            '--index-url https://example.invalid/simple',
            'foo[extra]==1.0 ; python_version>"3"',
            'bar @ https://example.invalid/bar-1.0-py3-none-any.whl',
            '-e .',
            'torch'
        ].join('\n')
    );

    assert.deepEqual(
        parsed.map((item) => item.name),
        ['numpy', 'pandas', 'foo', 'bar', 'torch']
    );
    assert.equal(parsed[0].spec, 'numpy>=1.26');
    assert.equal(parsed[2].spec, 'foo==1.0');
    assert.equal(parsed[3].spec, '');
});

test('dependency check reports only packages that are not installed', async (t) => {
    const base = fsSync.mkdtempSync(path.join(os.tmpdir(), 'vlauncher-deps-'));
    t.after(() => {
        try {
            fsSync.rmSync(base, { recursive: true, force: true });
        } catch (_e) {
            /* ignore */
        }
    });
    const nodesDir = path.join(base, 'ComfyUI', 'custom_nodes');
    fsSync.mkdirSync(path.join(nodesDir, 'NodeA'), { recursive: true });
    fsSync.writeFileSync(path.join(nodesDir, 'NodeA', 'requirements.txt'), 'numpy\nmissingpkg>=1.0\n');
    fsSync.mkdirSync(path.join(nodesDir, 'NodeB'), { recursive: true });
    fsSync.writeFileSync(path.join(nodesDir, 'NodeB', 'requirements.txt'), 'numpy\n');
    fsSync.mkdirSync(path.join(nodesDir, 'NodeC'), { recursive: true });

    const report = await nodes.checkRequirements({
        comfyRoot: base,
        installedNames: ['NumPy'] // case-insensitive comparison
    });

    assert.equal(report.ok, true);
    assert.equal(report.nodes.length, 1);
    assert.equal(report.nodes[0].name, 'NodeA');
    assert.deepEqual(
        report.nodes[0].missing.map((item) => item.name),
        ['missingpkg']
    );
    assert.deepEqual(report.uniqueSpecs, ['missingpkg>=1.0']);
});

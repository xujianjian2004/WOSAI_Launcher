'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const cli = require('../electron/cli.cjs');

function makeDeps(over = {}) {
    const out = [];
    return {
        out: (text) => out.push(text),
        version: () => '1.0.0',
        getLauncherDir: () => '/app/launcher',
        getComfyDir: () => '/app/comfy',
        describeEnvironment: () => ({
            layout: 'desktop',
            python: { executable: '/p', source: 'venv' },
            git: { executable: '/g', source: 'system' }
        }),
        configPath: '/app/launcher/launcher-settings.json',
        isRunning: () => false,
        isInstalled: () => true,
        listPlugins: async () => ({ ok: true, items: [{ dirName: 'A', name: 'A', enabled: true }] }),
        readFile: () => null,
        parseManifest: () => {
            throw new Error('nope');
        },
        verifyIntegrity: () => ({ ok: true }),
        _out: out,
        ...over
    };
}

const lastJson = (deps) => JSON.parse(deps._out[deps._out.length - 1]);

test('unknown command -> exit 9 with allowed list', async () => {
    const deps = makeDeps();
    const code = await cli.run(['bogus'], deps);
    assert.equal(code, cli.EXIT.BAD_ARGS);
    assert.equal(lastJson(deps).code, 'UNKNOWN_COMMAND');
    assert.ok(Array.isArray(lastJson(deps).allowed));
});

test('help returns the command tree and exit 0', async () => {
    const deps = makeDeps();
    const code = await cli.run(['help'], deps);
    assert.equal(code, 0);
    assert.ok(lastJson(deps).commands.status);
});

test('status installed -> exit 0, not installed -> exit 12', async () => {
    const ok = makeDeps();
    assert.equal(await cli.run(['status'], ok), cli.EXIT.OK);
    assert.equal(lastJson(ok).installed, true);

    const missing = makeDeps({ isInstalled: () => false });
    assert.equal(await cli.run(['status'], missing), cli.EXIT.NOT_INSTALLED);
    assert.equal(lastJson(missing).installed, false);
});

test('paths and info emit resolved environment json', async () => {
    const deps = makeDeps();
    assert.equal(await cli.run(['info'], deps), 0);
    assert.equal(lastJson(deps).layout, 'desktop');
    assert.equal(lastJson(deps).git, '/g');
    assert.equal(await cli.run(['paths'], deps), 0);
    assert.equal(lastJson(deps).launcherDir, '/app/launcher');
});

test('plugins not installed short-circuits to exit 12', async () => {
    const deps = makeDeps({ isInstalled: () => false });
    assert.equal(await cli.run(['plugins'], deps), cli.EXIT.NOT_INSTALLED);
    assert.equal(lastJson(deps).items.length, 0);
});

test('validate-manifest requires --file and maps invalid json to exit 10', async () => {
    const noFile = makeDeps();
    assert.equal(await cli.run(['validate-manifest'], noFile), cli.EXIT.BAD_ARGS);

    const bad = makeDeps({ readFile: () => '{ not json' });
    assert.equal(await cli.run(['validate-manifest', '--file', '/x.json'], bad), cli.EXIT.INVALID_MANIFEST);
});

test('validate-manifest accepts a good manifest', async () => {
    const deps = makeDeps({
        readFile: () =>
            JSON.stringify({
                manifest_version: 1,
                id: 'a',
                name: 'A',
                items: [
                    { id: 'p', kind: 'plugin', title: 'P', action: 'install', spec: 'https://github.com/x/y' }
                ]
            }),
        parseManifest: (j) => require('../electron/package-manifest.cjs').parseManifest(j),
        verifyIntegrity: (j) => require('../electron/package-manifest.cjs').verifyIntegrity(j)
    });
    const code = await cli.run(['validate-manifest', '--file', '/m.json'], deps);
    assert.equal(code, 0);
    assert.equal(lastJson(deps).items, 1);
});

test('plugins passes the resolved git executable through', async () => {
    let seen = null;
    const deps = makeDeps({
        gitExe: () => 'C:\\git\\cmd\\git.exe',
        listPlugins: async (root, gitExe) => {
            seen = gitExe;
            return { ok: true, items: [{ dirName: 'A' }] };
        }
    });
    assert.equal(await cli.run(['plugins'], deps), 0);
    assert.equal(seen, 'C:\\git\\cmd\\git.exe');
});

test('service throwing maps to a generic error exit 1', async () => {
    const deps = makeDeps({
        listPlugins: async () => {
            throw new Error('boom');
        }
    });
    const code = await cli.run(['plugins'], deps);
    assert.equal(code, cli.EXIT.ERROR);
    assert.equal(lastJson(deps).message, 'boom');
});

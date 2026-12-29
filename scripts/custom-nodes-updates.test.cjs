'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const cn = require('../electron/custom-nodes-service.cjs');

const GH = 'https://github.com/foo/bar';

test('markUpdated seeds a scoped, short-lived current status so refresh skips network', async () => {
    const { createUpdateService } = require('../electron/custom-nodes-updates.cjs');
    const svc = createUpdateService({
        nodesDir: () => '/never-used',
        resolveNode: () => {
            throw new Error('resolveNode must not run on a seeded cache hit');
        }
    });
    const item = {
        dirName: 'Plug',
        hash: 'abc1234',
        branch: 'main',
        isGit: true,
        remote: GH
    };

    svc.markUpdated({ comfyRoot: '/root', dirName: 'Plug', hash: 'abc1234' });
    const hit = await svc.checkUpdates({
        comfyRoot: '/root',
        gitExe: 'git',
        items: [item],
        settings: {}
    });
    assert.equal(hit.updates.Plug.status, 'current');
    assert.equal(hit.unreachable, 0);

    // A newer hash replaces the old entry instead of leaving it behind.
    svc.markUpdated({ comfyRoot: '/root', dirName: 'Plug', hash: 'def5678' });
    const oldHash = await svc.checkUpdates({
        comfyRoot: '/root',
        gitExe: 'git',
        items: [item],
        settings: {}
    });
    assert.notEqual(oldHash.updates.Plug.status, 'current');
    const newHash = await svc.checkUpdates({
        comfyRoot: '/root',
        gitExe: 'git',
        items: [{ ...item, hash: 'def5678' }],
        settings: {}
    });
    assert.equal(newHash.updates.Plug.status, 'current');

    // Another environment with the same dirName/hash must not inherit the seed.
    const other = await svc.checkUpdates({
        comfyRoot: '/other',
        gitExe: 'git',
        items: [{ ...item, hash: 'def5678' }],
        settings: {}
    });
    assert.notEqual(other.updates.Plug.status, 'current');

    // Seeded proof expires quickly so a later refresh re-verifies the network.
    const realNow = Date.now;
    Date.now = () => realNow() + 61_000;
    try {
        const expired = await svc.checkUpdates({
            comfyRoot: '/root',
            gitExe: 'git',
            items: [{ ...item, hash: 'def5678' }],
            settings: {}
        });
        assert.notEqual(expired.updates.Plug.status, 'current');
    } finally {
        Date.now = realNow;
    }
});

test('no mirror: origin is tried before any accelerator', () => {
    const targets = cn.lsRemoteTargets(GH, { useGithubMirror: false });
    assert.equal(targets[0], 'origin');
    // GitHub gets accelerator fallbacks after origin.
    assert.ok(targets.some((t) => t.includes('ghfast.top') || t.includes('gh-proxy.com')));
});

test('mirror enabled: configured mirror comes first, then origin', () => {
    const targets = cn.lsRemoteTargets(GH, {
        useGithubMirror: true,
        githubMirrorUrl: 'https://ghproxy.net/'
    });
    assert.equal(targets[0], 'https://ghproxy.net/https://github.com/foo/bar');
    assert.ok(targets.includes('origin'));
});

test('non-github remotes only use origin (no github accelerators)', () => {
    const targets = cn.lsRemoteTargets('https://gitlab.com/foo/bar', { useGithubMirror: false });
    assert.deepEqual(targets, ['origin']);
});

test('targets are de-duplicated and never empty', () => {
    const targets = cn.lsRemoteTargets(GH, { useGithubMirror: true, githubMirrorUrl: 'https://ghfast.top/' });
    const unique = new Set(targets);
    assert.equal(unique.size, targets.length);
    assert.ok(targets.length >= 2);
});

// Regression (ComfyUI-Apt_Preset): the repo commits __pycache__/*.pyc, Python
// rewrites them on every run, and the LOCAL_CHANGES guard blocked every update.
test('update proceeds when only git-tracked .pyc files are modified', async () => {
    const { execFileSync } = require('node:child_process');
    const fsp = require('node:fs');
    const os = require('node:os');
    const pth = require('node:path');
    const g = (cwd, ...args) =>
        execFileSync(
            'git',
            ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgSign=false', ...args],
            { cwd, encoding: 'utf8', stdio: 'pipe' }
        ).toString();

    const tmp = fsp.mkdtempSync(pth.join(os.tmpdir(), 'cn-pyc-'));
    const remote = pth.join(tmp, 'remote.git');
    const seed = pth.join(tmp, 'seed');
    const cnRoot = pth.join(tmp, 'install');
    const nodesDir = pth.join(cnRoot, 'ComfyUI', 'custom_nodes');
    const clone = pth.join(nodesDir, 'Plug');
    const pyc = pth.join('__pycache__', 'a.cpython-313.pyc');

    execFileSync('git', ['init', '--bare', '--initial-branch=main', remote], { stdio: 'pipe' });
    fsp.mkdirSync(pth.join(seed, '__pycache__'), { recursive: true });
    fsp.writeFileSync(pth.join(seed, 'a.py'), 'v1\n');
    fsp.writeFileSync(pth.join(seed, pyc), 'stale\n');
    g(seed, 'init', '-b', 'main');
    g(seed, 'add', '-A');
    g(seed, 'commit', '-m', 'init');
    g(seed, 'push', remote, 'main:main');

    fsp.mkdirSync(nodesDir, { recursive: true });
    g(tmp, 'clone', remote, clone);
    // Upstream advances and touches the tracked .pyc (the hard case).
    fsp.writeFileSync(pth.join(clone, pyc), 'upstream-v2\n');
    g(clone, 'add', '-A');
    g(clone, 'commit', '-m', 'upstream');
    g(clone, 'push', 'origin', 'main');
    // Local checkout rewinds to v1 and Python regenerates the .pyc differently.
    g(clone, 'reset', '--hard', 'HEAD~1');
    fsp.writeFileSync(pth.join(clone, pyc), 'python-regenerated\n');

    const result = await cn.update({
        comfyRoot: cnRoot,
        gitExe: 'git',
        pythonExe: null,
        settings: {},
        dirName: 'Plug',
        onLog: () => {}
    });
    assert.equal(result.ok, true);
    assert.equal(result.changed, true);
    assert.equal(fsp.readFileSync(pth.join(clone, pyc), 'utf8').trim(), 'upstream-v2');
});

test('real source edits still block the update', async () => {
    const { execFileSync } = require('node:child_process');
    const fsp = require('node:fs');
    const os = require('node:os');
    const pth = require('node:path');
    const g = (cwd, ...args) =>
        execFileSync(
            'git',
            ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgSign=false', ...args],
            { cwd, encoding: 'utf8', stdio: 'pipe' }
        ).toString();

    const tmp = fsp.mkdtempSync(pth.join(os.tmpdir(), 'cn-dirty-'));
    const remote = pth.join(tmp, 'remote.git');
    const seed = pth.join(tmp, 'seed');
    const cnRoot = pth.join(tmp, 'install');
    const nodesDir = pth.join(cnRoot, 'ComfyUI', 'custom_nodes');
    const clone = pth.join(nodesDir, 'Plug');

    execFileSync('git', ['init', '--bare', '--initial-branch=main', remote], { stdio: 'pipe' });
    fsp.mkdirSync(seed, { recursive: true });
    fsp.writeFileSync(pth.join(seed, 'a.py'), 'v1\n');
    g(seed, 'init', '-b', 'main');
    g(seed, 'add', '-A');
    g(seed, 'commit', '-m', 'init');
    g(seed, 'push', remote, 'main:main');
    fsp.mkdirSync(nodesDir, { recursive: true });
    g(tmp, 'clone', remote, clone);
    // A genuine user edit must still be protected.
    fsp.writeFileSync(pth.join(clone, 'a.py'), 'my important change\n');

    await assert.rejects(
        () =>
            cn.update({
                comfyRoot: cnRoot,
                gitExe: 'git',
                pythonExe: null,
                settings: {},
                dirName: 'Plug',
                onLog: () => {}
            }),
        (err) => String(err.message).includes('local edits')
    );
});

// Regression (2026-12-25 bulk update): pin-version / rollback checkouts leave repos on a detached
// HEAD, where a bare `git pull --ff-only` can never run. Update must re-attach
// to the remote default branch and fast-forward it instead.
function detachedFixture(t, prefix) {
    const { execFileSync } = require('node:child_process');
    const fsp = require('node:fs');
    const os = require('node:os');
    const pth = require('node:path');
    const g = (cwd, ...args) =>
        execFileSync(
            'git',
            ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgSign=false', ...args],
            { cwd, encoding: 'utf8', stdio: 'pipe' }
        ).toString();

    const tmp = fsp.mkdtempSync(pth.join(os.tmpdir(), prefix));
    t.after(() => fsp.rmSync(tmp, { recursive: true, force: true }));
    const remote = pth.join(tmp, 'remote.git');
    const seed = pth.join(tmp, 'seed');
    const cnRoot = pth.join(tmp, 'install');
    const nodesDir = pth.join(cnRoot, 'ComfyUI', 'custom_nodes');
    const clone = pth.join(nodesDir, 'Plug');

    execFileSync('git', ['init', '--bare', '--initial-branch=main', remote], { stdio: 'pipe' });
    fsp.mkdirSync(seed, { recursive: true });
    fsp.writeFileSync(pth.join(seed, 'a.py'), 'v1\n');
    g(seed, 'init', '-b', 'main');
    g(seed, 'add', '-A');
    g(seed, 'commit', '-m', 'init');
    g(seed, 'push', remote, 'main:main');
    fsp.mkdirSync(nodesDir, { recursive: true });
    g(tmp, 'clone', remote, clone);
    // Upstream advances to c2.
    fsp.writeFileSync(pth.join(clone, 'a.py'), 'v2\n');
    g(clone, 'add', '-A');
    g(clone, 'commit', '-m', 'upstream');
    g(clone, 'push', 'origin', 'main');
    return { g, fsp, pth, cnRoot, clone };
}

// Regression (BSAI-Qwen-Prompt-Enhancer): an interrupted checkout left the repo
// without .git/index and missing a tracked file. Without an index every tracked
// file looks deleted and the old content diff lazy-fetched every blob of a
// blob:none partial clone until it timed out, dumping thousands of paths.
test('update rebuilds a missing index and restores missing tracked files', async (t) => {
    const { execFileSync } = require('node:child_process');
    const fsp = require('node:fs');
    const os = require('node:os');
    const pth = require('node:path');
    const g = (cwd, ...args) =>
        execFileSync(
            'git',
            ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgSign=false', ...args],
            { cwd, encoding: 'utf8', stdio: 'pipe' }
        ).toString();

    const tmp = fsp.mkdtempSync(pth.join(os.tmpdir(), 'cn-noindex-'));
    t.after(() => fsp.rmSync(tmp, { recursive: true, force: true }));
    const remote = pth.join(tmp, 'remote.git');
    const seed = pth.join(tmp, 'seed');
    const cnRoot = pth.join(tmp, 'install');
    const nodesDir = pth.join(cnRoot, 'ComfyUI', 'custom_nodes');
    const clone = pth.join(nodesDir, 'Plug');

    execFileSync('git', ['init', '--bare', '--initial-branch=main', remote], { stdio: 'pipe' });
    fsp.mkdirSync(seed, { recursive: true });
    fsp.writeFileSync(pth.join(seed, 'a.py'), 'v1\n');
    fsp.writeFileSync(pth.join(seed, 'b.py'), 'keep\n');
    g(seed, 'init', '-b', 'main');
    g(seed, 'add', '-A');
    g(seed, 'commit', '-m', 'init');
    g(seed, 'push', remote, 'main:main');
    fsp.mkdirSync(nodesDir, { recursive: true });
    g(tmp, 'clone', remote, clone);
    // Upstream advances a.py; local stays on the old commit.
    fsp.writeFileSync(pth.join(clone, 'a.py'), 'v2\n');
    g(clone, 'add', '-A');
    g(clone, 'commit', '-m', 'upstream');
    g(clone, 'push', 'origin', 'main');
    g(clone, 'reset', '--hard', 'HEAD~1');
    // Simulate an interrupted checkout: no index, one tracked file missing,
    // another still holding stale content, plus a genuine untracked user file
    // that must survive.
    fsp.rmSync(pth.join(clone, '.git', 'index'), { force: true });
    fsp.rmSync(pth.join(clone, 'b.py'));
    fsp.writeFileSync(pth.join(clone, 'a.py'), 'stale-before-interrupt\n');
    fsp.writeFileSync(pth.join(clone, 'note.txt'), 'mine\n');

    const logs = [];
    const result = await cn.update({
        comfyRoot: cnRoot,
        gitExe: 'git',
        pythonExe: null,
        settings: {},
        dirName: 'Plug',
        onLog: (line) => logs.push(line)
    });
    assert.equal(result.ok, true);
    assert.equal(result.changed, true);
    assert.equal(fsp.readFileSync(pth.join(clone, 'a.py'), 'utf8').trim(), 'v2');
    assert.equal(fsp.readFileSync(pth.join(clone, 'b.py'), 'utf8').trim(), 'keep');
    assert.equal(fsp.readFileSync(pth.join(clone, 'note.txt'), 'utf8').trim(), 'mine');
    assert.ok(logs.some((line) => line.includes('Rebuilt missing git index')));
    assert.ok(logs.some((line) => line.includes('Restored 2 tracked file(s) to match HEAD')));
});

test('update re-attaches a detached HEAD repo to the default branch', async (t) => {
    const { g, fsp, pth, cnRoot, clone } = detachedFixture(t, 'cn-detach-');
    // Pin-style rewind to the first commit and detach.
    g(clone, 'checkout', '--detach', 'HEAD~1');
    assert.equal(g(clone, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'HEAD');

    const result = await cn.update({
        comfyRoot: cnRoot,
        gitExe: 'git',
        pythonExe: null,
        settings: {},
        dirName: 'Plug',
        onLog: () => {}
    });
    assert.equal(result.ok, true);
    assert.equal(result.changed, true);
    // Back on the branch and at the remote tip.
    assert.equal(g(clone, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'main');
    assert.equal(fsp.readFileSync(pth.join(clone, 'a.py'), 'utf8').trim(), 'v2');
});

test('detached repo without a local branch is created at the remote tip', async (t) => {
    const { g, fsp, pth, cnRoot, clone } = detachedFixture(t, 'cn-detach-nb-');
    g(clone, 'checkout', '--detach', 'HEAD~1');
    g(clone, 'branch', '-D', 'main');

    const result = await cn.update({
        comfyRoot: cnRoot,
        gitExe: 'git',
        pythonExe: null,
        settings: {},
        dirName: 'Plug',
        onLog: () => {}
    });
    assert.equal(result.ok, true);
    assert.equal(result.changed, true);
    assert.equal(g(clone, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'main');
    assert.equal(fsp.readFileSync(pth.join(clone, 'a.py'), 'utf8').trim(), 'v2');
});

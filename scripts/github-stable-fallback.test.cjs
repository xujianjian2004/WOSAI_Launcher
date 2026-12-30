const test = require('node:test');
const assert = require('node:assert/strict');

const svc = require('../services/githubService.ts');

// A GitHub-hosted checkout whose API is rate-limited must still show the
// stable list from locally mirrored tags (git protocol ignores the API quota).
const TAG_SHA = 'a'.repeat(39) + '1';
const HEAD_SHA = 'b'.repeat(39) + '2';

const fakeGit = async (cmd) => {
    if (cmd.startsWith('remote get-url')) return 'https://github.com/comfyanonymous/ComfyUI';
    if (cmd.startsWith('rev-parse --abbrev-ref')) return 'master';
    if (cmd.startsWith('rev-parse --is-shallow')) return 'false';
    if (cmd.startsWith('config --get-all remote.origin.fetch'))
        return '+refs/heads/*:refs/remotes/origin/*\n';
    if (cmd.startsWith('fetch')) return '';
    if (cmd.startsWith('for-each-ref')) return `v0.3.40|${TAG_SHA}|${TAG_SHA}|2026-12-01\n`;
    if (cmd.startsWith('log')) return `${HEAD_SHA}\x1ffix: something\x1f2026-12-02 +0800\n`;
    throw new Error('unexpected git command: ' + cmd);
};

const run = async (fetchImpl) => {
    globalThis.window = { electronAPI: { gitCommand: fakeGit } };
    const realFetch = globalThis.fetch;
    globalThis.fetch = fetchImpl;
    svc.__setGitRunner(null);
    try {
        return await svc.fetchAllVersions(true, {});
    } finally {
        globalThis.fetch = realFetch;
        delete globalThis.window;
    }
};

test('403 rate-limited API falls back to local tags instead of an error row', async () => {
    const fetchImpl = async () => ({ ok: false, status: 403, json: async () => ({}) });
    const { stable, dev } = await run(fetchImpl);
    assert.ok(stable.length > 0);
    assert.notEqual(stable[0].id, 'Error', 'stable list must not surface the API failure');
    assert.equal(stable[0].fullId, TAG_SHA);
    assert.equal(stable[0].message, 'v0.3.40');
    assert.equal(dev[0].fullId, HEAD_SHA);
});

test('network-level fetch failure also falls back to local tags', async () => {
    const fetchImpl = async () => {
        throw new Error('connect ETIMEDOUT');
    };
    const { stable } = await run(fetchImpl);
    assert.notEqual(stable[0].id, 'Error');
    assert.equal(stable[0].fullId, TAG_SHA);
});

test('dev list includes commits that only exist on origin/<branch>', async () => {
    // Regression: `git fetch` moves origin/master but never the checked-out
    // local branch; the old single-ref log stopped at the local tip and hid
    // every freshly fetched upstream commit.
    const NEW = 'd'.repeat(39) + '4';
    const LOCAL = 'e'.repeat(39) + '5';
    const runner = async (cmd) => {
        if (cmd.startsWith('remote get-url')) return 'https://github.com/comfyanonymous/ComfyUI';
        if (cmd.startsWith('rev-parse --abbrev-ref')) return 'master';
        if (cmd.startsWith('rev-parse --is-shallow')) return 'false';
        if (cmd.startsWith('config --get-all remote.origin.fetch'))
            return '+refs/heads/*:refs/remotes/origin/*\n';
        if (cmd.startsWith('fetch')) return '';
        if (cmd.startsWith('for-each-ref')) return '';
        if (cmd.startsWith('log origin/master master'))
            return `${NEW}\x1ffeat: handle a|b nodes\x1f2026-12-22 +0800\n${LOCAL}\x1folder local\x1f2026-12-19 +0800\n`;
        throw new Error('unexpected git command: ' + cmd);
    };
    globalThis.window = { electronAPI: { gitCommand: runner } };
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, json: async () => [] });
    svc.__setGitRunner(null);
    try {
        const { dev } = await svc.fetchAllVersions(true, {});
        assert.equal(dev[0].fullId, NEW, 'newest upstream commit must be listed');
        assert.equal(dev[0].message, 'feat: handle a|b nodes', 'pipe chars in a subject stay intact');
        assert.equal(dev[1].fullId, LOCAL);
    } finally {
        globalThis.fetch = realFetch;
        delete globalThis.window;
    }
});

test('remote refresh adds branch refspec for tag-only origin checkouts', async () => {
    // Regression: a checkout cloned from a single tag has
    // `remote.origin.fetch = +refs/tags/<tag>:refs/tags/<tag>`. `fetch --all --tags`
    // then only moves tags, origin/master stays frozen at the installed release and
    // the dev list never shows newer upstream commits.
    const commands = [];
    const UPSTREAM = 'f'.repeat(39) + '6';
    const runner = async (cmd) => {
        commands.push(cmd);
        if (cmd.startsWith('remote get-url')) return 'https://github.com/Comfy-Org/ComfyUI.git';
        if (cmd.startsWith('rev-parse --abbrev-ref')) return 'HEAD'; // detached checkout
        if (cmd.startsWith('rev-parse --is-shallow')) return 'false';
        if (cmd.startsWith('config --get-all remote.origin.fetch'))
            return '+refs/tags/v0.42.1:refs/tags/v0.42.1\n';
        if (cmd.startsWith('fetch')) return '';
        if (cmd.startsWith('for-each-ref')) return '';
        if (cmd.startsWith('log origin/master'))
            return `${UPSTREAM}\x1ffeat: fresh upstream\x1f2026-12-25 07:59:19 +0000\n`;
        throw new Error('unexpected git command: ' + cmd);
    };
    globalThis.window = { electronAPI: { gitCommand: runner } };
    svc.__setGitRunner(null);
    try {
        const { dev } = await svc.fetchAllVersions(true, {});
        const fetchCmds = commands.filter((c) => c.startsWith('fetch'));
        assert.equal(fetchCmds.length, 1, 'stable + dev must share one remote fetch');
        assert.match(fetchCmds[0], /^fetch origin\b/);
        assert.ok(fetchCmds[0].includes('--tags'));
        assert.ok(
            fetchCmds[0].includes('+refs/heads/master:refs/remotes/origin/master'),
            'branch refspec must not depend on origin config'
        );
        assert.equal(dev[0].fullId, UPSTREAM);
    } finally {
        delete globalThis.window;
    }
});

test('healthy API response is used directly', async () => {
    const API_SHA = 'c'.repeat(39) + '3';
    const fetchImpl = async (url) => {
        if (String(url).includes('/releases')) {
            return {
                ok: true,
                json: async () => [
                    {
                        tag_name: 'v0.9.9',
                        name: 'Release 0.9.9',
                        published_at: '2026-12-20T00:00:00Z',
                        target_commitish: API_SHA
                    }
                ]
            };
        }
        return { ok: true, json: async () => [] };
    };
    const { stable } = await run(fetchImpl);
    assert.equal(stable[0].fullId, API_SHA);
});

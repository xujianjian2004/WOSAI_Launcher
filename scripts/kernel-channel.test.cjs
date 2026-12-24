const test = require('node:test');
const assert = require('node:assert/strict');

const svc = require('../services/githubService.ts');

const settings = {};

test('detectKernelChannel: exact tag on HEAD -> stable', async () => {
    svc.__setGitRunner(async (cmd) => {
        if (cmd.startsWith('describe')) return 'v0.3.40\n';
        throw new Error('should not be reached');
    });
    assert.equal(await svc.detectKernelChannel(settings), 'stable');
});

test('detectKernelChannel: no exact tag but repo readable -> dev', async () => {
    svc.__setGitRunner(async (cmd) => {
        if (cmd.startsWith('describe')) {
            const e = new Error('no tags match');
            e.code = 128;
            throw e;
        }
        if (cmd.startsWith('rev-parse')) return 'abc1234def5678\n';
        throw new Error('unexpected ' + cmd);
    });
    assert.equal(await svc.detectKernelChannel(settings), 'dev');
});

test('detectKernelChannel: no repository at all -> undefined (no guess)', async () => {
    svc.__setGitRunner(async () => {
        throw new Error('not a git repository');
    });
    assert.equal(await svc.detectKernelChannel(settings), undefined);
});

test('resetting the runner falls back to the electron bridge (absent here -> undefined)', async () => {
    svc.__setGitRunner(null);
    // No window.electronAPI in plain node: both probes throw, so the answer is
    // deliberately undefined rather than a guessed tab.
    assert.equal(await svc.detectKernelChannel(settings), undefined);
});

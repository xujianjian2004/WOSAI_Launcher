'use strict';

/**
 * Repository URL helpers for installing/updating custom nodes: canonical URL
 * validation, folder-name derivation, mirror candidate ordering and the
 * throttled clone helper.
 */
const { fail, run } = require('./child-run.cjs');
const { ACCELERATOR_HOSTS, firstLine, removeDirQuiet } = require('./shared-util.cjs');

function normalizeRepoUrl(url) {
    const value = (url || '')
        .trim()
        .replace(/\.git$/, '')
        .replace(/\/$/, '');
    if (!value) fail('INVALID_URL', 'Repository URL is required');
    if (!/^(https?:\/\/|git@)/i.test(value))
        fail('INVALID_URL', 'Only http(s) or git@ repository URLs are supported');
    return value;
}

function dirNameFromUrl(url) {
    const base = url.split(/[\\/]/).pop() || '';
    const cleaned = base.replace(/\.git$/i, '').replace(/[^A-Za-z0-9._-]/g, '-');
    if (!cleaned || cleaned === '.' || cleaned === '..')
        fail('INVALID_URL', 'Cannot derive a folder name from the URL');
    return cleaned;
}

function withMirror(url, settings) {
    const useMirror = settings && (settings.useGithubMirror || settings.useGitHubProxy);
    if (!useMirror || !/^https?:\/\/github\.com\//i.test(url)) return '';
    const mirror = (settings.githubMirrorUrl || 'https://ghproxy.net/').replace(/\/$/, '');
    return `${mirror}/${url}`;
}

// GitHub is unreachable from some networks and a single accelerator can be
// stale or flaky, so a clone walks through several of them before giving up.
// The host list is shared with the ComfyUI installer (see shared-util.cjs).

/** Ordered list of URLs to try for a clone: user preference first, direct last. */
function cloneCandidates(repo, settings) {
    const isGithub = /^https?:\/\/github\.com\//i.test(repo);
    if (!isGithub) return [repo];

    const accelerated = [];
    const configured = withMirror(repo, settings);
    if (configured) accelerated.push(configured);
    for (const host of ACCELERATOR_HOSTS) {
        const url = `${host.replace(/\/$/, '')}/${repo}`;
        if (!accelerated.includes(url)) accelerated.push(url);
    }
    const useMirror = settings && (settings.useGithubMirror || settings.useGitHubProxy);
    return useMirror ? [...accelerated, repo] : [repo, ...accelerated];
}

async function clone(gitExe, url, target, onLog, idleTimeoutMs = 90000) {
    // Shallow single-branch, no tags: large plugin repos fetch fewer objects.
    await run(gitExe, ['clone', '--progress', '--depth', '1', '--no-tags', '--single-branch', url, target], {
        timeoutMs: 900000,
        idleTimeoutMs,
        onLog
    });
}

module.exports = {
    normalizeRepoUrl,
    dirNameFromUrl,
    withMirror,
    firstLine,
    cloneCandidates,
    removeDirQuiet,
    clone
};

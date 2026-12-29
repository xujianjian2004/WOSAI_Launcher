'use strict';

/**
 * Custom-node update checks: compare each node's local commit with the branch
 * head advertised by its remote. `ls-remote` only reads refs, so this stays
 * cheap enough for the whole list (a few hundred ms per repo, six at a time).
 */
const { run, readRemoteUrl, mapLimit } = require('./child-run.cjs');
const { ACCELERATOR_HOSTS } = require('./shared-util.cjs');

const UPDATE_TTL = 10 * 60 * 1000;
// A successful update proves the repo now matches the remote branch head. Seed
// that proof with a short TTL so the refresh that follows never waits on
// ls-remote (which can take tens of seconds on a blocked network), while a
// later manual refresh still re-verifies against the network.
const SEEDED_TTL = 60 * 1000;
// Long sessions across several environments can accumulate per-repo entries;
// keep the cache bounded instead of growing with every switch/commit.
const MAX_CACHE_ENTRIES = 500;

function setBounded(map, key, value) {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    while (map.size > MAX_CACHE_ENTRIES) {
        const oldest = map.keys().next().value;
        map.delete(oldest);
    }
}

// A single source can be stale or network-blocked while another works; a
// blocked source throws, so we walk the candidates and only give up
// (→ 'unreachable') when every one of them fails. This is what stops a dead
// network from being reported as "everything up to date".
// The host list is shared with the installer paths (see shared-util.cjs).

function lsRemoteTargets(repo, settings) {
    const isGithub = /^https?:\/\/github\.com\//i.test(repo);
    const useMirror = Boolean(settings && (settings.useGithubMirror || settings.useGitHubProxy));
    const configured =
        useMirror && settings.githubMirrorUrl
            ? `${String(settings.githubMirrorUrl).replace(/\/$/, '')}/${repo}`
            : '';
    const ordered = [];
    if (configured) ordered.push(configured);
    ordered.push('origin');
    if (isGithub) for (const host of ACCELERATOR_HOSTS) ordered.push(`${host.replace(/\/$/, '')}/${repo}`);
    return [...new Set(ordered.filter(Boolean))];
}

/**
 * Resolve the remote branch head, trying each candidate source. Returns
 * { reachable, hash } — reachable=false means every source failed (offline /
 * blocked), deliberately distinct from a reachable "no such ref".
 * `knownRemote` (from the earlier listing) skips re-reading .git/config. The
 * primary source (origin / mirror) gets the full budget; extra github
 * accelerators get a shorter one so a fully dead network can't stack N×12s.
 */
async function remoteHeadMulti(gitExe, dir, branch, settings, knownRemote = '') {
    const ref = branch && branch !== 'HEAD' ? `refs/heads/${branch}` : 'HEAD';
    const targets = lsRemoteTargets(knownRemote || readRemoteUrl(dir), settings);
    for (let index = 0; index < targets.length; index += 1) {
        try {
            // First two candidates are origin/mirror; later accelerators time out faster.
            const budget = index < 2 ? 12000 : 6000;
            const output = await run(gitExe, ['-C', dir, 'ls-remote', targets[index], ref], {
                timeoutMs: budget
            });
            const line = (output || '').split(/\r?\n/).find(Boolean);
            return { reachable: true, hash: line ? line.split(/\s+/)[0] || '' : '' };
        } catch (error) {
            if (error && error.code === 'MISSING_EXECUTABLE') break;
            // try the next source
        }
    }
    return { reachable: false, hash: '' };
}

function createUpdateService({ nodesDir, resolveNode }) {
    const updateCache = new Map();

    // Cache the .git/config remote URL per dirName so re-checks within the TTL
    // window never re-read the file. list() already populates it via `remote`.
    const remoteCache = new Map();

    async function checkUpdates({ comfyRoot, gitExe, items = [], settings }) {
        if (!gitExe) return { ok: false, code: 'MISSING_GIT', updates: {} };
        const root = nodesDir(comfyRoot);
        const targets = (Array.isArray(items) ? items : []).filter(
            (item) => item && item.isGit && item.dirName
        );

        const updates = {};
        let unreachable = 0;
        // Scope both caches to the active install: two environments can contain the
        // same dirName backed by different repos, and a shared key would report one
        // environment's status for the other within the TTL window.
        const scope = String(comfyRoot || '');
        await mapLimit(targets, 6, async (item) => {
            const key = `${scope}|${item.dirName}|${item.hash || ''}`;
            const cached = updateCache.get(key);
            if (cached && Date.now() - cached.at < (cached.ttl || UPDATE_TTL)) {
                updates[item.dirName] = cached.value;
                if (cached.value.status === 'unreachable') unreachable += 1;
                return;
            }
            let value = { status: 'unknown', remoteHash: '' };
            try {
                const dir = resolveNode(root, item.dirName);
                const remote = item.remote || remoteCache.get(`${scope}|${item.dirName}`) || '';
                if (remote) setBounded(remoteCache, `${scope}|${item.dirName}`, remote);
                const { reachable, hash } = await remoteHeadMulti(gitExe, dir, item.branch, settings, remote);
                if (!reachable) {
                    // Every source failed: never claim "current". Report it so the UI can
                    // show an offline hint instead of a false all-up-to-date.
                    value = { status: 'unreachable', remoteHash: '' };
                } else if (!hash) {
                    value = { status: 'unknown', remoteHash: '' };
                } else if (!item.hash) {
                    // No resolvable local HEAD (broken .git layout, or readGitInfo fell
                    // back to null): `hash.startsWith('')` is always true, so claiming
                    // "current" would hide a real update. Stay honest instead.
                    value = { status: 'unknown', remoteHash: hash };
                } else {
                    value = hash.startsWith(item.hash)
                        ? { status: 'current', remoteHash: hash }
                        : { status: 'behind', remoteHash: hash };
                }
            } catch (error) {
                value = { status: 'unknown', remoteHash: '' };
            }
            if (value.status === 'unreachable') unreachable += 1;
            setBounded(updateCache, key, { at: Date.now(), value });
            updates[item.dirName] = value;
        });

        return { ok: true, updates, unreachable, checked: targets.length };
    }

    function forgetUpdates() {
        updateCache.clear();
        remoteCache.clear();
    }

    /**
     * Record a successful update: the freshly fetched merge proves the new local
     * hash matches the remote tip (used right after an update so the list flips
     * to "current" instantly instead of waiting for a network re-check).
     * Old entries for the same node are dropped so stale statuses cannot leak
     * into later hash-less lookups.
     */
    function markUpdated({ comfyRoot, dirName, hash }) {
        if (!dirName) return;
        const scope = String(comfyRoot || '');
        const prefix = `${scope}|${dirName}|`;
        for (const key of [...updateCache.keys()]) {
            if (key.startsWith(prefix)) updateCache.delete(key);
        }
        if (!hash) return;
        setBounded(updateCache, `${prefix}${hash}`, {
            at: Date.now(),
            ttl: SEEDED_TTL,
            value: { status: 'current', remoteHash: hash }
        });
    }

    return { checkUpdates, forgetUpdates, markUpdated, lsRemoteTargets };
}

module.exports = { createUpdateService, lsRemoteTargets };

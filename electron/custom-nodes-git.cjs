'use strict';

/** Git helpers shared by custom-node listing, update and checkout. */

const path = require('path');
const fs = require('fs');
const { run, formatDate } = require('./child-run.cjs');
const { readGitMeta } = require('./git-meta.cjs');

/**
 * HEAD metadata for a node. Fast path reads .git files directly (no spawn);
 * only repos with layouts we cannot parse fall back to one `git log` call.
 */
async function readGitInfo(dir, gitExe) {
    const meta = await readGitMeta(dir);
    if (meta)
        return { hash: meta.hash, date: formatDate(meta.iso), message: meta.message, branch: meta.branch };
    if (!gitExe) return null;
    try {
        const out = await run(gitExe, ['-C', dir, 'log', '-1', '--format=%h%x1f%cI%x1f%s%x1f%D'], {
            timeoutMs: 15000
        });
        const line = out.trim();
        if (!line) return null;
        const [hash = '', iso = '', message = '', refs = ''] = line.split('\x1f');
        const head = refs.match(/HEAD -> ([^,\s]+)/);
        return {
            hash,
            date: formatDate(iso),
            message: message.trim(),
            branch: head ? head[1] : 'HEAD'
        };
    } catch (_error) {
        return null;
    }
}

/** Split git output into real entries, dropping advisory noise. */
function gitLines(text) {
    return String(text || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !/^warning:/i.test(line) && !/^hint:/i.test(line));
}

/**
 * An interrupted clone/checkout can leave a repo without `.git/index`. Every
 * tracked file then looks deleted, and content-based diffs on partial clones
 * (blob:none) try to lazy-fetch every blob. Rebuild the index from HEAD
 * without touching the working tree; returns true when a rebuild happened.
 */
async function rebuildMissingIndex({ gitExe, target }) {
    const gitDir = path.join(target, '.git');
    try {
        if (!fs.statSync(gitDir).isDirectory()) return false;
    } catch (_error) {
        return false;
    }
    if (fs.existsSync(path.join(gitDir, 'index'))) return false;
    await run(gitExe, ['-C', target, 'read-tree', 'HEAD'], { timeoutMs: 60000 });
    return true;
}

/** Restore paths from the index in argv-sized chunks. */
async function checkoutPaths({ gitExe, target, files, timeoutMs = 120000 }) {
    for (let i = 0; i < files.length; i += 100) {
        await run(
            gitExe,
            ['--literal-pathspecs', '-C', target, 'checkout', '--', ...files.slice(i, i + 100)],
            { timeoutMs }
        );
    }
}

/** Split `git diff --name-status` output into deleted and modified paths. */
function splitDiffStatus(text) {
    const deleted = [];
    const modified = [];
    for (const line of gitLines(text)) {
        const tab = line.indexOf('\t');
        if (tab < 0) continue;
        const status = line.slice(0, tab).trim();
        const file = line.slice(tab + 1);
        if (!file) continue;
        if (status.startsWith('D')) deleted.push(file);
        else modified.push(file);
    }
    return { deleted, modified };
}

/** True when `refs/heads/<name>` exists locally. */
async function hasLocalBranch(gitExe, dir, name) {
    try {
        await run(gitExe, ['-C', dir, 'rev-parse', '--verify', '--quiet', `refs/heads/${name}`], {
            timeoutMs: 30000
        });
        return true;
    } catch (_error) {
        return false;
    }
}

/**
 * Default branch of `origin`, cheap first: the clone-time symbolic ref
 * (`refs/remotes/origin/HEAD`) is exact for every normal clone; only when it
 * is missing (older clones, remotes renamed) does this fall back to one
 * `ls-remote --symref` round-trip. Returns '' when neither answers — the
 * caller then reports DETACHED_HEAD instead of running a pull that must fail.
 */
async function resolveRemoteDefaultBranch(gitExe, dir) {
    try {
        const out = await run(gitExe, ['-C', dir, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], {
            timeoutMs: 30000
        });
        const match = String(out || '')
            .trim()
            .match(/refs\/remotes\/origin\/(.+)$/);
        if (match) return match[1].trim();
    } catch (_error) {
        /* no cached remote HEAD — try the network below */
    }
    try {
        const out = await run(gitExe, ['-C', dir, 'ls-remote', '--symref', 'origin', 'HEAD'], {
            timeoutMs: 60000
        });
        const match = String(out || '').match(/ref:\s+refs\/heads\/(.+?)\s+HEAD/);
        if (match) return match[1].trim();
    } catch (_error) {
        /* unreachable remote or no HEAD symref */
    }
    return '';
}

module.exports = {
    readGitInfo,
    gitLines,
    rebuildMissingIndex,
    checkoutPaths,
    splitDiffStatus,
    hasLocalBranch,
    resolveRemoteDefaultBranch
};

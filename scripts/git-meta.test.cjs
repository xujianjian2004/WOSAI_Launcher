'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readGitMeta } = require('../electron/git-meta.cjs');

// Build a throwaway repo owned by the sandbox user (no ownership surprises).
function makeRepo() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-gitmeta-'));
    const git = (args) =>
        execFileSync('git', ['-C', dir, ...args], {
            encoding: 'utf8',
            env: {
                ...process.env,
                GIT_AUTHOR_NAME: 'Tester',
                GIT_AUTHOR_EMAIL: 't@example.com',
                GIT_COMMITTER_NAME: 'Tester',
                GIT_COMMITTER_EMAIL: 't@example.com',
                GIT_AUTHOR_DATE: '1700000000 +0800',
                GIT_COMMITTER_DATE: '1700000000 +0800'
            }
        });
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.email', 't@example.com']);
    git(['config', 'user.name', 'Tester']);
    return { dir, git };
}

function cleanup(dir) {
    // git.exe creates the .git files (read-only pack objects). In a hardened
    // sandbox, deleting another process's files is a terminal policy block that
    // cannot be caught in JS, so we skip removal there and rely on the OS temp
    // reaper. On a normal dev machine we clear attrs and delete as expected.
    if (/sandbox-runtime|\.qwenworkcn/.test(dir)) return;
    try {
        fs.chmodSync(dir, 0o700);
    } catch (_e) {
        /* ignore */
    }
    try {
        fs.rmSync(dir, { recursive: true, force: true });
    } catch (_e) {
        /* ignore */
    }
}

test('loose objects: hash/branch/date/subject match git', async () => {
    const { dir, git } = makeRepo();
    try {
        fs.writeFileSync(path.join(dir, 'a.txt'), 'hello');
        git(['add', '.']);
        git(['commit', '-q', '-m', 'first commit subject']);
        const meta = await readGitMeta(dir);
        const full = git(['rev-parse', 'HEAD']).trim();
        assert.ok(meta, 'direct read succeeded');
        assert.equal(meta.hash, full.slice(0, 7));
        assert.equal(meta.branch, 'main');
        assert.equal(meta.message, 'first commit subject');
        // %cI ground truth must be the same instant.
        const iso = git(['log', '-1', '--format=%cI']).trim();
        assert.equal(new Date(meta.iso).getTime(), new Date(iso).getTime());
        // ...and it must carry the commit's own +0800 offset, not UTC.
        assert.match(meta.iso, /\+08:00$/);
    } finally {
        cleanup(dir);
    }
});

test('packed lookup closes .idx/.pack handles before returning', async () => {
    const { dir, git } = makeRepo();
    try {
        fs.writeFileSync(path.join(dir, 'a.txt'), 'handle release\n');
        git(['add', '.']);
        git(['commit', '-q', '-m', 'packed subject']);
        const revs = git(['rev-list', '--objects', '--all']);
        execFileSync('git', ['-C', dir, 'pack-objects', '.git/objects/pack/handles'], {
            input: revs,
            encoding: 'utf8'
        });
        const head = git(['rev-parse', 'HEAD']).trim();
        const looseDir = path.join(dir, '.git', 'objects', head.slice(0, 2));
        fs.renameSync(looseDir, looseDir + '.hidden');
        const meta = await readGitMeta(dir);
        assert.equal(meta && meta.fullHash, head);
        // Windows refuses to rename a file still held open; moving both pack
        // files proves the lookup released every repository handle.
        const packDir = path.join(dir, '.git', 'objects', 'pack');
        const packed = fs.readdirSync(packDir).filter((n) => /\.(idx|pack)$/.test(n));
        assert.ok(packed.length >= 2, 'expected pack + idx files');
        for (const name of packed) {
            const from = path.join(packDir, name);
            const moved = `${from}.moved`;
            fs.renameSync(from, moved);
            fs.renameSync(moved, from);
        }
    } finally {
        cleanup(dir);
    }
});

test('packed objects with delta chains: pack then hide loose', async () => {
    const { dir, git } = makeRepo();
    try {
        // Several similar files so pack-objects emits zlib deltas.
        for (let i = 0; i < 6; i++) {
            fs.writeFileSync(path.join(dir, 'f.txt'), 'base line\n'.repeat(40) + 'variant ' + i + '\n');
            git(['add', '.']);
            git(['commit', '-q', '-m', `commit ${i}`]);
        }
        // Write a pack WITHOUT deleting loose objects — `git repack -d`/`prune`
        // delete files and trip the sandbox's permanent-delete block. pack-objects
        // only writes; we then rename the loose object dir to force the packed path.
        const revs = git(['rev-list', '--objects', '--all']);
        execFileSync('git', ['-C', dir, 'pack-objects', '.git/objects/pack/auto'], {
            input: revs,
            encoding: 'utf8',
            env: {
                ...process.env,
                GIT_AUTHOR_NAME: 'T',
                GIT_AUTHOR_EMAIL: 't@e.com',
                GIT_COMMITTER_NAME: 'T',
                GIT_COMMITTER_EMAIL: 't@e.com'
            }
        });
        const head = git(['rev-parse', 'HEAD']).trim();
        const looseDir = path.join(dir, '.git', 'objects', head.slice(0, 2));
        fs.renameSync(looseDir, looseDir + '.hidden'); // rename, not delete
        assert.equal(fs.existsSync(looseDir), false, 'loose commit objects hidden');
        const meta = await readGitMeta(dir);
        assert.equal(meta.hash, head.slice(0, 7));
        assert.equal(meta.message, 'commit 5');
        assert.equal(meta.branch, 'main');
    } finally {
        cleanup(dir);
    }
});

test('packed-refs resolution (no loose ref file)', async () => {
    const { dir, git } = makeRepo();
    try {
        fs.writeFileSync(path.join(dir, 'a'), 'x');
        git(['add', '.']);
        git(['commit', '-q', '-m', 'packed ref test']);
        git(['pack-refs', '--all']);
        assert.equal(
            fs.existsSync(path.join(dir, '.git', 'refs', 'heads', 'main')),
            false,
            'loose ref removed'
        );
        const meta = await readGitMeta(dir);
        assert.equal(meta.message, 'packed ref test');
        assert.equal(meta.branch, 'main');
    } finally {
        cleanup(dir);
    }
});

test('detached HEAD reports branch HEAD', async () => {
    const { dir, git } = makeRepo();
    try {
        fs.writeFileSync(path.join(dir, 'a'), '1');
        git(['add', '.']);
        git(['commit', '-q', '-m', 'one']);
        fs.writeFileSync(path.join(dir, 'a'), '2');
        git(['add', '.']);
        git(['commit', '-q', '-m', 'two']);
        const first = git(['rev-parse', 'HEAD~1']).trim();
        git(['checkout', '-q', '--detach', first]);
        const meta = await readGitMeta(dir);
        assert.equal(meta.branch, 'HEAD');
        assert.equal(meta.message, 'one');
    } finally {
        cleanup(dir);
    }
});

test('subject folds the first paragraph like git %s', async () => {
    const { dir, git } = makeRepo();
    try {
        fs.writeFileSync(path.join(dir, 'a'), '1');
        git(['add', '.']);
        git(['commit', '-q', '-m', 'line one\nline two\n\nbody paragraph']);
        const meta = await readGitMeta(dir);
        const gitSubject = git(['log', '-1', '--format=%s']).trim();
        assert.equal(meta.message, gitSubject);
        assert.equal(meta.message, 'line one line two');
    } finally {
        cleanup(dir);
    }
});

test('non-repository returns null (caller falls back)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-notgit-'));
    try {
        assert.equal(await readGitMeta(dir), null);
    } finally {
        cleanup(dir);
    }
});

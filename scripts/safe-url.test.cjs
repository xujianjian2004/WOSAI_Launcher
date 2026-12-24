'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { safeHttpUrl, remoteToWebUrl } = require('../services/safeUrl.ts');
const github = require('../services/githubService.ts');

test('safeHttpUrl accepts only absolute http(s) URLs', () => {
    assert.equal(safeHttpUrl('https://github.com/foo/bar'), 'https://github.com/foo/bar');
    assert.equal(safeHttpUrl('http://example.com'), 'http://example.com/'); // URL-normalized
});

test('safeHttpUrl rejects javascript:/data:/relative/empty', () => {
    assert.equal(safeHttpUrl('javascript:alert(1)'), '');
    assert.equal(safeHttpUrl('JaVaScRiPt:alert(1)'), '');
    assert.equal(safeHttpUrl('data:text/html,<script>'), '');
    assert.equal(safeHttpUrl('github.com/foo'), ''); // not absolute
    assert.equal(safeHttpUrl(''), '');
    assert.equal(safeHttpUrl(undefined), '');
    assert.equal(safeHttpUrl(null), '');
});

test('commitUrl never emits a javascript: base from a hostile remote', () => {
    const url = github.commitUrl({ url: 'javascript:alert(1)', branch: 'main' }, 'deadbeef');
    assert.ok(!url.startsWith('javascript:'), `got ${url}`);
    assert.ok(url.startsWith('https://github.com/'), `fallback expected, got ${url}`);
});

test('commitUrl uses a real http remote and encodes the commit id', () => {
    const url = github.commitUrl({ url: 'https://github.com/Comfy-Org/ComfyUI.git' }, 'abc123');
    assert.equal(url, 'https://github.com/Comfy-Org/ComfyUI/commit/abc123');
});

// remoteToWebUrl — turns any git remote (incl. SSH) into a clickable https link.

test('remoteToWebUrl passes an existing https remote through unchanged', () => {
    assert.equal(remoteToWebUrl('https://github.com/owner/repo'), 'https://github.com/owner/repo');
    assert.equal(remoteToWebUrl('https://github.com/owner/repo/'), 'https://github.com/owner/repo');
});

test('remoteToWebUrl normalises an scp-style github remote to https', () => {
    assert.equal(remoteToWebUrl('git@github.com:owner/repo.git'), 'https://github.com/owner/repo');
    assert.equal(remoteToWebUrl('git@github.com:owner/repo'), 'https://github.com/owner/repo');
});

test('remoteToWebUrl normalises ssh:// (with user and port) and git://', () => {
    assert.equal(remoteToWebUrl('ssh://git@github.com/owner/repo.git'), 'https://github.com/owner/repo');
    assert.equal(remoteToWebUrl('ssh://git@github.com:22/owner/repo.git'), 'https://github.com/owner/repo');
    assert.equal(remoteToWebUrl('git://github.com/owner/repo.git'), 'https://github.com/owner/repo');
});

test('remoteToWebUrl normalises non-github hosts too', () => {
    assert.equal(remoteToWebUrl('git@bitbucket.org:team/proj.git'), 'https://bitbucket.org/team/proj');
    assert.equal(remoteToWebUrl('https://gitlab.example.com/a/b'), 'https://gitlab.example.com/a/b');
});

test('remoteToWebUrl returns empty for local paths, drive letters, bare hosts and junk', () => {
    assert.equal(remoteToWebUrl(''), '');
    assert.equal(remoteToWebUrl('   '), '');
    assert.equal(remoteToWebUrl('C:\\ComfyUI'), '');
    assert.equal(remoteToWebUrl('D:/repos/x'), '');
    assert.equal(remoteToWebUrl('/mnt/share/repo'), '');
    assert.equal(remoteToWebUrl('../relative/repo'), '');
    assert.equal(remoteToWebUrl('just-a-name'), '');
    assert.equal(remoteToWebUrl('git@github.com:owner'), ''); // no repo segment
    assert.equal(remoteToWebUrl('javascript:alert(1)'), '');
});

test('a normalised ssh link survives the safeHttpUrl href guard', () => {
    const href = safeHttpUrl(remoteToWebUrl('git@github.com:owner/repo.git'));
    assert.equal(href, 'https://github.com/owner/repo');
});

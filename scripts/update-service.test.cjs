'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const u = require('../electron/update-service.cjs');

test('isNewer compares semver ignoring a v-prefix', () => {
    assert.equal(u.isNewer('1.1.0', '1.0.0'), true);
    assert.equal(u.isNewer('v1.0.1', '1.0.0'), true);
    assert.equal(u.isNewer('1.0.0', '1.0.0'), false);
    assert.equal(u.isNewer('0.9.9', '1.0.0'), false);
    assert.equal(u.isNewer('', '1.0.0'), false);
});

test('pickAsset prefers a windows x64 portable exe', () => {
    const assets = [
        { name: 'wosai-launcher-1.1.0-mac.zip', browser_download_url: 'a' },
        { name: 'wosai-launcher-1.1.0-win-x64-portable.zip', browser_download_url: 'b' },
        { name: 'wosai-launcher-1.1.0-linux.AppImage', browser_download_url: 'c' }
    ];
    const picked = u.pickAsset(assets, { platform: 'win32', arch: 'x64' });
    assert.match(picked.name, /win-x64-portable\.zip$/);
});

test('pickAsset returns null for an empty list', () => {
    assert.equal(u.pickAsset([], { platform: 'win32' }), null);
});

test('extractSha256 reads a per-asset checksum from the release body', () => {
    const body = [
        'Changes:',
        '- fix crash',
        'wosai-launcher-1.1.0-win-x64-portable.zip  sha256=' + 'ab'.repeat(32)
    ].join('\n');
    assert.equal(u.extractSha256(body, 'wosai-launcher-1.1.0-win-x64-portable.zip'), 'ab'.repeat(32));
    assert.equal(u.extractSha256(body, 'other.zip'), '');
});

test('apply argv round-trips through parse', () => {
    const argv = ['electron', 'main', ...u.buildApplyArgv('C:\\app\\new.exe', 4242)];
    const parsed = u.parseApplyArgv(argv);
    assert.equal(parsed.stagedExe, 'C:\\app\\new.exe');
    assert.equal(parsed.fromPid, 4242);
});

test('parseApplyArgv returns null when the flag is absent', () => {
    assert.equal(u.parseApplyArgv(['electron', 'main', '--other']), null);
});

test('apiUrls differ by channel and list all hosts', () => {
    const stable = u.apiUrls('stable');
    const beta = u.apiUrls('beta');
    assert.equal(stable.length, 2);
    assert.ok(stable[0].endsWith('/releases/latest'));
    assert.ok(beta[0].includes('/releases/tags/beta'));
});

test("isTrustedDownloadUrl accepts this project's release path and the CDN hosts", () => {
    assert.equal(
        u.isTrustedDownloadUrl(`https://github.com/${u.OWNER}/${u.REPO}/releases/download/v1/a.exe`),
        true
    );
    assert.equal(u.isTrustedDownloadUrl('https://objects.githubusercontent.com/x'), true);
    assert.equal(u.isTrustedDownloadUrl('https://codeload.github.com/o/r'), true);
});

test('isTrustedDownloadUrl rejects a foreign GitHub repository path', () => {
    // The host is trusted, the repository is not: an index a mirror (or a tampered
    // fallback host) can serve must not point the download at another project's
    // release asset with a matching sha256 of its own.
    assert.equal(u.isTrustedDownloadUrl('https://github.com/evil/repo/releases/download/v1/a.exe'), false);
    assert.equal(
        u.isTrustedDownloadUrl(`https://github.com/${u.OWNER}/other/releases/download/v1/a.exe`),
        false
    );
    assert.equal(u.isTrustedDownloadUrl(`https://github.com/${u.OWNER}/${u.REPO}/releases/latest`), false);
});

test('isTrustedDownloadUrl rejects arbitrary / insecure hosts unless they are the mirror', () => {
    assert.equal(u.isTrustedDownloadUrl('https://evil.example/a.exe'), false);
    assert.equal(u.isTrustedDownloadUrl('http://github.com/o/r/a.exe'), false); // not https
    assert.equal(u.isTrustedDownloadUrl('ext::sh -c calc'), false);
    assert.equal(u.isTrustedDownloadUrl(''), false);
    // The configured GitHub mirror fronts downloads too.
    assert.equal(
        u.isTrustedDownloadUrl('https://ghmirror.example/o/r/a.exe', 'https://ghmirror.example/'),
        true
    );
    assert.equal(u.isTrustedDownloadUrl('https://ghmirror.example/o/r/a.exe', ''), false);
});

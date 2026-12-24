'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const crypto = require('node:crypto');
const guard = require('../electron/net-guard.cjs');
const { raceFetch } = require('../electron/net-fetch.cjs');
const { netFetch } = require('../electron/net-fetch.cjs');

test('isPrivateHost blocks loopback / private / link-local / CGNAT / metadata names', () => {
    for (const host of [
        '127.0.0.1',
        '127.1.2.3',
        '10.0.0.1',
        '172.16.0.9',
        '172.31.255.255',
        '192.168.1.1',
        '169.254.169.254',
        '100.64.0.1',
        '0.0.0.0',
        '224.0.0.1',
        'localhost',
        'API.LOCALHOST',
        'ip6-localhost',
        '[::1]',
        '::1',
        'fe80::1',
        '[fd00::1]',
        '[::ffff:10.0.0.1]',
        // hex-serialised forms of the same private addresses (WHATWG URL normalises
        // [::ffff:127.0.0.1] to [::ffff:7f00:1]), plus NAT64 / 6to4 / multicast
        '[::ffff:7f00:1]',
        '::ffff:7f00:1',
        '[0:0:0:0:0:ffff:127.0.0.1]',
        '[64:ff9b::7f00:1]',
        '[2002:7f00:1::]',
        '[2002:a9fe:a9fe::]',
        '[ff02::1]'
    ]) {
        assert.ok(guard.isPrivateHost(host), `${host} must be blocked`);
    }
    for (const host of [
        'github.com',
        'api.github.com',
        '8.8.8.8',
        '172.32.0.1',
        '100.128.0.1',
        'mirror.aliyuncs.com',
        '[::ffff:8.8.8.8]',
        '[64:ff9b::808:808]',
        '[2002:808:808::]',
        '[2606:4700:4700::1111]'
    ]) {
        assert.ok(!guard.isPrivateHost(host), `${host} must pass`);
    }
});

test('assertSafeUrl enforces protocol and the SSRF posture, allowInternal opts out', () => {
    assert.throws(() => guard.assertSafeUrl('ftp://example.com/x'), { code: 'BAD_PROTOCOL' });
    assert.throws(() => guard.assertSafeUrl('http://127.0.0.1:8188/system_stats'), { code: 'SSRF_BLOCKED' });
    assert.throws(() => guard.assertSafeUrl('http://metadata.google.internal/x'), { code: 'SSRF_BLOCKED' });
    assert.throws(() => guard.assertSafeUrl('not a url'), { code: 'BAD_URL' });
    assert.strictEqual(guard.assertSafeUrl('https://api.github.com/x').hostname, 'api.github.com');
    assert.strictEqual(guard.assertSafeUrl('http://127.0.0.1:8188/x', { allowInternal: true }).port, '8188');
});

test('netFetch re-checks the SSRF posture on every redirect hop', async () => {
    const seen = [];
    const makeRes = (status, location) => ({
        status,
        headers: { get: (key) => (String(key).toLowerCase() === 'location' ? location : null) },
        body: { cancel: () => {} }
    });
    const realFetch = global.fetch;
    global.fetch = async (url) => {
        seen.push(String(url));
        if (String(url) === 'https://8.8.8.8/start') return makeRes(302, 'https://8.8.8.8/mid');
        if (String(url) === 'https://8.8.8.8/mid') return makeRes(302, 'http://169.254.169.254/latest');
        return makeRes(200, null);
    };
    try {
        await assert.rejects(() => netFetch('https://8.8.8.8/start'), { code: 'SSRF_BLOCKED' });
        assert.ok(
            seen.some((u) => u.includes('8.8.8.8/mid')),
            'followed the external hop'
        );
        assert.ok(!seen.some((u) => u.includes('169.254')), 'blocked BEFORE requesting the link-local hop');
    } finally {
        global.fetch = realFetch;
    }
});

test('errorPageHint catches HTML bodies and undersized payloads', () => {
    assert.match(
        guard.errorPageHint({ contentType: 'text/html; charset=utf-8', head: Buffer.from('x'.repeat(64)) }),
        /HTML/
    );
    assert.match(guard.errorPageHint({ head: Buffer.from('<!DOCTYPE html>\n<html>') }), /HTML/);
    assert.match(guard.errorPageHint({ head: Buffer.from('ab'), minLength: 100 }), /过小/);
    assert.strictEqual(
        guard.errorPageHint({ contentType: 'application/zip', head: Buffer.from('PK\u0003\u0004rest') }),
        ''
    );
});

test('magic sniffers and sha256 match known vectors', () => {
    assert.ok(guard.MAGIC.zip(Buffer.from('PK\u0003\u0004')));
    assert.ok(!guard.MAGIC.zip(Buffer.from('PK\u0005\u0006')));
    assert.ok(guard.MAGIC.exe(Buffer.from('MZ\u0090\u0000')));
    assert.ok(guard.MAGIC.gzip(Buffer.from([0x1f, 0x8b, 0x08])));
    assert.strictEqual(
        guard.sha256Hex(Buffer.from('abc')),
        crypto.createHash('sha256').update('abc').digest('hex')
    );
});

test('raceFetch: the fast source wins, the 404 and the slow source never hold it hostage', async () => {
    const server = http.createServer((req, res) => {
        if (req.url === '/fast') {
            res.writeHead(200, { 'content-type': 'application/octet-stream' });
            res.end('FAST-PAYLOAD');
            return;
        }
        if (req.url === '/slow') {
            setTimeout(() => {
                res.writeHead(200);
                res.end('SLOW');
            }, 3000);
            return;
        }
        res.writeHead(404);
        res.end('nope');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        const raced = await raceFetch([`${base}/slow`, `${base}/missing`, `${base}/fast`], {
            timeoutMs: 5000,
            allowInternal: true
        });
        assert.ok(raced.url.endsWith('/fast'), `winner was ${raced.url}`);
        const body = await raced.response.text();
        assert.strictEqual(body, 'FAST-PAYLOAD');
    } finally {
        server.close();
    }
});

test('raceFetch: all candidates failing surfaces the failure, empty list is rejected', async () => {
    await assert.rejects(() => raceFetch([], { allowInternal: true }), { code: 'NO_URLS' });
    const server = http.createServer((_req, res) => {
        res.writeHead(503);
        res.end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
        await assert.rejects(
            () =>
                raceFetch(
                    [
                        `http://127.0.0.1:${server.address().port}/a`,
                        `http://127.0.0.1:${server.address().port}/b`
                    ],
                    { timeoutMs: 4000, allowInternal: true }
                ),
            { code: 'RACE_ALL_FAILED' }
        );
    } finally {
        server.close();
    }
});

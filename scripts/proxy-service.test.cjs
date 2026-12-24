'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const proxy = require('../electron/proxy-service.cjs');

test('normalizeProxy accepts bare host:port and forces a scheme', () => {
    assert.equal(proxy.normalizeProxy('127.0.0.1:7890'), 'http://127.0.0.1:7890');
    assert.equal(proxy.normalizeProxy('http://127.0.0.1:7890'), 'http://127.0.0.1:7890');
    assert.equal(proxy.normalizeProxy('http://127.0.0.1:7890/'), 'http://127.0.0.1:7890');
    assert.equal(proxy.normalizeProxy('https://user:pass@host:8080'), 'https://user:pass@host:8080');
});

test('normalizeProxy rejects garbage and non-http schemes', () => {
    assert.equal(proxy.normalizeProxy(''), '');
    assert.equal(proxy.normalizeProxy('   '), '');
    assert.equal(proxy.normalizeProxy('socks5://x'), '');
    assert.equal(proxy.normalizeProxy('ftp://host:21'), '');
    assert.equal(proxy.normalizeProxy('not a url at all'), '');
});

test('applyProcessEnv sets and clears env cleanly', () => {
    proxy.applyProcessEnv({ useProxy: true, proxyUrl: '127.0.0.1:7890' });
    assert.equal(process.env.HTTP_PROXY, 'http://127.0.0.1:7890');
    assert.equal(process.env.http_proxy, 'http://127.0.0.1:7890');
    proxy.applyProcessEnv({ useProxy: false, proxyUrl: '' });
    assert.ok(!process.env.HTTP_PROXY);
    assert.ok(!process.env.http_proxy);
});

test('applyProcessEnv leaves the GIT_CONFIG_* namespace to git-safe-dir', () => {
    // git-safe-dir.cjs owns GIT_CONFIG_COUNT / KEY_n / VALUE_n (the safe.directory
    // block). Writing http.proxy there from either side clobbered the other.
    process.env.GIT_CONFIG_COUNT = '4';
    process.env.GIT_CONFIG_KEY_0 = 'safe.directory';
    proxy.applyProcessEnv({ useProxy: true, proxyUrl: '127.0.0.1:7890' });
    assert.equal(process.env.GIT_CONFIG_COUNT, '4');
    assert.equal(process.env.GIT_CONFIG_KEY_0, 'safe.directory');
    proxy.applyProcessEnv({ useProxy: false, proxyUrl: '' });
    assert.equal(process.env.GIT_CONFIG_COUNT, '4');
    assert.equal(process.env.GIT_CONFIG_KEY_0, 'safe.directory');
    delete process.env.GIT_CONFIG_COUNT;
    delete process.env.GIT_CONFIG_KEY_0;
});

test('no manual proxy follows the SYSTEM proxy, not direct', async () => {
    const calls = [];
    const session = {
        setProxy: (opts) => {
            calls.push(opts);
            return Promise.resolve();
        },
        resolveProxy: () => Promise.resolve('PROXY 127.0.0.1:10808')
    };
    const res = await proxy.apply({ useProxy: false, proxyUrl: '' }, session);
    assert.deepEqual(calls[0], { mode: 'system' });
    assert.equal(res.source, 'system');
    assert.equal(res.proxy, 'http://127.0.0.1:10808');
    // subprocesses inherit it too: git reads http_proxy/https_proxy through libcurl
    assert.equal(process.env.HTTPS_PROXY, 'http://127.0.0.1:10808');
    assert.equal(process.env.http_proxy, 'http://127.0.0.1:10808');
    // and the ComfyUI server stays direct
    assert.ok(String(process.env.NO_PROXY).includes('127.0.0.1'));
    // clean up the process env for later tests
    proxy.applyProcessEnv({ useProxy: false });
});

test('manual proxy still pins fixed_servers and wins over the system', async () => {
    const calls = [];
    const session = {
        setProxy: (opts) => {
            calls.push(opts);
            return Promise.resolve();
        },
        resolveProxy: () => Promise.resolve('PROXY 127.0.0.1:10808')
    };
    const res = await proxy.apply({ useProxy: true, proxyUrl: '127.0.0.1:7890' }, session);
    assert.equal(calls[0].mode, 'fixed_servers');
    assert.equal(calls[0].proxyRules, 'http://127.0.0.1:7890');
    assert.equal(res.source, 'manual');
    assert.equal(process.env.http_proxy, 'http://127.0.0.1:7890');
    proxy.applyProcessEnv({ useProxy: false });
});

test('detectSystemProxy parses DIRECT / PAC chains / garbage', async () => {
    assert.equal(await proxy.detectSystemProxy({ resolveProxy: () => Promise.resolve('DIRECT') }), '');
    assert.equal(
        await proxy.detectSystemProxy({
            resolveProxy: () => Promise.resolve('PROXY 127.0.0.1:10808; DIRECT')
        }),
        'http://127.0.0.1:10808'
    );
    assert.equal(
        await proxy.detectSystemProxy({ resolveProxy: () => Promise.resolve('SOCKS5 127.0.0.1:1080') }),
        ''
    ); // git can't take it via http.proxy
    assert.equal(
        await proxy.detectSystemProxy({ resolveProxy: () => Promise.reject(new Error('nope')) }),
        ''
    );
    assert.equal(await proxy.detectSystemProxy(null), '');
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { raceFetch, netFetch } = require('../electron/net-fetch.cjs');

function withFakeFetch(impl, fn) {
    return async () => {
        const original = global.fetch;
        global.fetch = impl;
        try {
            await fn();
        } finally {
            global.fetch = original;
        }
    };
}

test(
    'raceFetch replays the first chunk and streams the remainder cleanly',
    withFakeFetch(
        async () => {
            const body = new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode('hello '));
                    controller.enqueue(new TextEncoder().encode('world'));
                    controller.close();
                }
            });
            return new Response(body, { status: 200, headers: { 'content-type': 'application/zip' } });
        },
        async () => {
            const raced = await raceFetch(['https://example.com/pkg.zip'], { timeoutMs: 2000 });
            const chunks = [];
            for await (const chunk of raced.response.body) chunks.push(Buffer.from(chunk).toString('utf8'));
            assert.strictEqual(chunks.join(''), 'hello world');
        }
    )
);

test(
    'raceFetch errors the consumer stream on mid-download failure instead of hanging forever',
    withFakeFetch(
        async () => {
            let reads = 0;
            const body = new ReadableStream({
                pull(controller) {
                    reads += 1;
                    if (reads === 1) {
                        controller.enqueue(new TextEncoder().encode('PK\x03\x04'));
                        return;
                    }
                    if (reads === 2) {
                        controller.error(new Error('connection reset by peer'));
                    }
                },
                cancel() {
                    return undefined;
                }
            });
            return new Response(body, { status: 200 });
        },
        async () => {
            const raced = await raceFetch(['https://example.com/big.zip'], { timeoutMs: 10000 });
            // If pump() swallowed the error without push.error(), this loop would hang
            // until the test runner timed out.
            await assert.rejects(
                (async () => {
                    for await (const _chunk of raced.response.body) {
                        // consume until failure
                    }
                })(),
                /connection reset by peer/
            );
        }
    )
);

test('raceFetch times out when all sources stall before first byte', async () => {
    const original = global.fetch;
    global.fetch = (_url, init) =>
        new Promise((_resolve, reject) => {
            if (init && init.signal) {
                init.signal.addEventListener('abort', () => reject(new Error('aborted')), {
                    once: true
                });
            }
        });
    try {
        await assert.rejects(raceFetch(['https://example.com/slow.zip'], { timeoutMs: 100 }), (err) => {
            assert.ok(['RACE_TIMEOUT', 'RACE_ALL_FAILED'].includes(err.code));
            return true;
        });
    } finally {
        global.fetch = original;
    }
});

test('netFetch rejects non-http protocols and literal private IPs', async () => {
    await assert.rejects(netFetch('file:///etc/passwd'), (err) => err.code === 'BAD_PROTOCOL');
    await assert.rejects(
        netFetch('http://127.0.0.1:8188/system_stats'),
        (err) => err.code === 'SSRF_BLOCKED'
    );
});

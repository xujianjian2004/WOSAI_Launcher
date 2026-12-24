'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const cn = require('../electron/custom-nodes-service.cjs');

function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vlauncher-list-'));
    const nodes = path.join(root, 'ComfyUI', 'custom_nodes');
    fs.mkdirSync(nodes, { recursive: true });
    fs.mkdirSync(path.join(nodes, 'alpha'), { recursive: true });
    return { root, nodes };
}

test('list caches within TTL and returns fresh after invalidateList', async () => {
    const { root, nodes } = fixture();
    try {
        const first = await cn.list({ comfyRoot: root, gitExe: '' });
        assert.deepEqual(
            first.items.map((i) => i.dirName),
            ['alpha']
        );

        // Add a node behind the service's back; a cached read must not see it yet.
        fs.mkdirSync(path.join(nodes, 'beta'), { recursive: true });
        const cached = await cn.list({ comfyRoot: root, gitExe: '' });
        assert.deepEqual(
            cached.items.map((i) => i.dirName),
            ['alpha'],
            'should still be the cached listing'
        );

        cn.invalidateList();
        const fresh = await cn.list({ comfyRoot: root, gitExe: '' });
        assert.deepEqual(
            fresh.items.map((i) => i.dirName),
            ['alpha', 'beta'],
            'invalidate forces a rescan'
        );
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('a different comfyRoot does not reuse another root cache', async () => {
    const a = fixture();
    const b = fs.mkdtempSync(path.join(os.tmpdir(), 'vlauncher-list-b-'));
    fs.mkdirSync(path.join(b, 'ComfyUI', 'custom_nodes', 'gamma'), { recursive: true });
    try {
        await cn.list({ comfyRoot: a.root, gitExe: '' }); // cache for a
        const fromB = await cn.list({ comfyRoot: b, gitExe: '' });
        assert.deepEqual(
            fromB.items.map((i) => i.dirName),
            ['gamma']
        );
    } finally {
        fs.rmSync(a.root, { recursive: true, force: true });
        fs.rmSync(b, { recursive: true, force: true });
    }
});

test('missing custom_nodes dir is not cached (reappears once created)', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vlauncher-list-miss-'));
    try {
        const missing = await cn.list({ comfyRoot: root, gitExe: '' });
        assert.equal(missing.code, 'NO_CUSTOM_NODES_DIR');
        fs.mkdirSync(path.join(root, 'ComfyUI', 'custom_nodes', 'delta'), { recursive: true });
        const now = await cn.list({ comfyRoot: root, gitExe: '' });
        assert.equal(now.ok, true, 'a dir that appears is picked up without waiting for the TTL');
        assert.deepEqual(
            now.items.map((i) => i.dirName),
            ['delta']
        );
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

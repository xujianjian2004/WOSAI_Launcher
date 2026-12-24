'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const wf = require('../electron/workflow-service.cjs');

const ROOT = path.join('D:', 'fake', 'ComfyUI', 'user', 'default', 'workflows');

test('resolveInside refuses every traversal form', () => {
    assert.strictEqual(wf.resolveInside(ROOT, 'good.json'), path.join(ROOT, 'good.json'));
    assert.strictEqual(wf.resolveInside(ROOT, 'sub/good.json'), path.join(ROOT, 'sub', 'good.json'));
    assert.strictEqual(wf.resolveInside(ROOT, '../escape.json'), null);
    assert.strictEqual(wf.resolveInside(ROOT, '..\\escape.json'), null);
    assert.strictEqual(wf.resolveInside(ROOT, 'a/../../b'), null);
    assert.strictEqual(wf.resolveInside(ROOT, 'D:/other/place.json'), null);
    assert.strictEqual(wf.resolveInside(ROOT, ''), ROOT); // the root itself is allowed
});

test('parseGraph recognises graph, api and junk shapes', () => {
    assert.deepStrictEqual(
        wf.parseGraph({ nodes: [{ type: 'KSampler' }, { type: 'CheckpointLoaderSimple' }] }),
        { format: 'graph', classTypes: ['KSampler', 'CheckpointLoaderSimple'] }
    );
    assert.deepStrictEqual(wf.parseGraph({ 3: { class_type: 'KSampler', inputs: {} } }), {
        format: 'api',
        classTypes: ['KSampler']
    });
    assert.strictEqual(wf.parseGraph({ prompt: 'nope' }).format, 'unknown');
    assert.strictEqual(wf.parseGraph({}).format, 'unknown');
});

// Captured shape from the ComfyUI frontend: links as [id, fromNode, fromSlot, toNode, toSlot, type]
const GRAPH = {
    nodes: [
        {
            id: 1,
            type: 'CheckpointLoaderSimple',
            title: '',
            inputs: [],
            outputs: [
                { name: 'MODEL', links: [10] },
                { name: 'CLIP', links: [11] },
                { name: 'VAE', links: [12] }
            ],
            widgets_values: ['v1-5-pruned.safetensors']
        },
        {
            id: 2,
            type: 'KSampler',
            title: 'sample',
            inputs: [
                { name: 'model', type: 'MODEL', link: 10 },
                { name: 'positive', type: 'CONDITIONING', link: null },
                { name: 'negative', type: 'CONDITIONING', link: null },
                { name: 'latent_image', type: 'LATENT', link: 12 }
            ],
            outputs: [],
            widgets_values: [42, 'fixed', 20, 8.0, 'euler', 'normal', 1.0]
        }
    ],
    links: [
        [10, 1, 0, 2, 0, 'MODEL'],
        [12, 1, 2, 2, 3, 'VAE']
    ]
};

test('graphToApi maps links through the links table', () => {
    const { api, loose } = wf.graphToApi(GRAPH);
    assert.deepStrictEqual(api['2'].inputs.model, ['1', 0]);
    assert.deepStrictEqual(api['2'].inputs.latent_image, ['1', 2]);
    assert.strictEqual(api['2'].class_type, 'KSampler');
    assert.strictEqual(api['2']._meta.title, 'sample');
    // widget names come from the node's own non-link inputs (positive/negative
    // are slots here, so the 7 values fall back positionally → loose is counted)
    assert.ok(loose >= 1, 'unmatched widget count must be reported, not hidden');
});

test('graphToApi uses object_info ordering when the node lacks widget names', () => {
    const graph = {
        nodes: [
            {
                id: 5,
                type: 'EmptyLatentImage',
                inputs: [],
                outputs: [{ name: 'LATENT', links: [] }],
                widgets_values: [512, 512, 1]
            }
        ],
        links: []
    };
    const info = {
        EmptyLatentImage: { input: { required: { width: ['INT'], height: ['INT'], batch_size: ['INT'] } } }
    };
    const { api, loose } = wf.graphToApi(graph, info);
    assert.strictEqual(loose, 0);
    assert.deepStrictEqual(api['5'].inputs, { width: 512, height: 512, batch_size: 1 });
});

test('workflowsRoot points at the frontend workflows folder', () => {
    assert.strictEqual(
        wf.workflowsRoot('D:/Comfy'),
        path.join('D:/Comfy', 'ComfyUI', 'user', 'default', 'workflows')
    );
});

test('exportApi honours a custom destination folder, empty keeps beside-source', () => {
    const fs = require('fs');
    const os = require('os');
    const comfy = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-wf-'));
    const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-out-'));
    try {
        const root = wf.workflowsRoot(comfy);
        fs.mkdirSync(root, { recursive: true });
        fs.writeFileSync(
            path.join(root, 'g.json'),
            JSON.stringify({
                nodes: [{ id: 1, type: 'X', inputs: [], outputs: [], widgets_values: [1] }],
                links: []
            })
        );
        const r = wf.exportApi(comfy, 'g.json', null, dest);
        assert.strictEqual(path.dirname(r.path), dest);
        assert.strictEqual(path.basename(r.path), 'g.api.json');
        assert.ok(fs.existsSync(r.path));
        const r2 = wf.exportApi(comfy, 'g.json', null, '');
        assert.strictEqual(r2.path, path.join(root, 'g.api.json'));
    } finally {
        fs.rmSync(comfy, { recursive: true, force: true });
        fs.rmSync(dest, { recursive: true, force: true });
    }
});

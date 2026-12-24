'use strict';

const test = require('node:test');
const assert = require('node:assert');
const mt = require('../electron/modeltools-service.cjs');

test('displayName turns filenames into search-friendly names', () => {
    assert.strictEqual(mt.displayName('my_lora_v3.0.safetensors'), 'my lora v3.0');
    assert.strictEqual(mt.displayName('animagine-v4.safetensors'), 'animagine v4');
});

test('bucketBySize keeps only contested sizes', () => {
    const buckets = mt.bucketBySize([
        { path: 'a', size: 10 },
        { path: 'b', size: 10 },
        { path: 'c', size: 20 }
    ]);
    assert.strictEqual(buckets.length, 1);
    assert.deepStrictEqual(
        buckets[0].map((f) => f.path),
        ['a', 'b']
    );
});

test('parseCivitaiSearch normalises the items envelope', () => {
    const parsed = mt.parseCivitaiSearch({
        items: [
            { id: 123, name: 'MyLora', type: 'LORA', nsfw: false, creator: { username: 'dev' } },
            { name: 'no id' },
            null
        ]
    });
    assert.strictEqual(parsed.length, 1);
    assert.strictEqual(parsed[0].pageUrl, 'https://civitai.com/models/123');
    assert.strictEqual(parsed[0].source, 'civitai');
});

test('parseCivitaiDetail maps versions, trained words, files and preview', () => {
    const versions = mt.parseCivitaiDetail({
        modelVersions: [
            {
                name: 'V2.0',
                trainedWords: ['word1', 'word2'],
                files: [{ name: 'v2.safetensors', sizeKB: 1000, hashes: { SHA256: 'ab12' }, type: 'Model' }],
                images: [{ url: 'https://img/1.jpg' }]
            }
        ]
    });
    assert.strictEqual(versions[0].name, 'V2.0');
    assert.deepStrictEqual(versions[0].trainedWords, ['word1', 'word2']);
    assert.strictEqual(versions[0].files[0].size, 1000 * 1024);
    assert.strictEqual(versions[0].files[0].sha256, 'ab12');
    assert.strictEqual(versions[0].preview, 'https://img/1.jpg');
});

test('parseHfSearch / parseModelScopeSearch tolerate their own envelopes', () => {
    const hf = mt.parseHfSearch([
        { id: 'team/model-a', pipeline_tag: 'text-to-image', downloads: 42 },
        { modelId: 'no-id-field' }
    ]);
    assert.strictEqual(hf[0].pageUrl, 'https://huggingface.co/team/model-a');
    assert.strictEqual(hf[0].name, 'model-a');

    const ms = mt.parseModelScopeSearch({ data: { Model: [{ Name: 'demo-model', Namespace: 'demo' }] } });
    assert.strictEqual(ms[0].id, 'demo/demo-model');
    assert.strictEqual(ms[0].pageUrl, 'https://modelscope.cn/models/demo/demo-model');
    assert.deepStrictEqual(mt.parseModelScopeSearch({}), []);
});

test('sidecar path is deterministic and suffix-only', () => {
    assert.strictEqual(mt.sidecarPath('/m/a.safetensors'), '/m/a.safetensors.wosai.json');
});

test('findDuplicates walks async and reports byte-identical groups', async () => {
    const fs = require('fs');
    const path = require('path');
    const os = require('os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-dupes-'));
    try {
        fs.mkdirSync(path.join(dir, 'Lora'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'checkpoint'), { recursive: true });
        const a = path.join(dir, 'Lora', 'one.safetensors');
        const b = path.join(dir, 'Lora', 'two.safetensors'); // same content, other name
        const c = path.join(dir, 'checkpoint', 'unique.safetensors'); // same size, other content
        fs.writeFileSync(a, Buffer.alloc(1024, 7));
        fs.writeFileSync(b, Buffer.alloc(1024, 7));
        fs.writeFileSync(c, Buffer.alloc(1024, 9));
        fs.writeFileSync(path.join(dir, 'Lora', 'notes.txt'), 'ignored'); // not a model ext
        const progress = [];
        const result = await mt.findDuplicates([dir], { onProgress: (p) => progress.push(p) });
        assert.strictEqual(result.scanned, 3);
        assert.strictEqual(result.groups.length, 1);
        assert.deepStrictEqual(result.groups[0].files.map((f) => path.basename(f)).sort(), [
            'one.safetensors',
            'two.safetensors'
        ]);
        assert.ok(
            progress.length > 0 && progress[progress.length - 1].done === progress[progress.length - 1].total
        );
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

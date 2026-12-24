const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const service = require('../electron/model-path-service.cjs');

function tempComfy() {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'wosai-model-paths-'));
    const comfy = path.join(base, 'ComfyUI');
    fs.mkdirSync(comfy, { recursive: true });
    return { base, comfy, cleanup: () => fs.rmSync(base, { recursive: true, force: true }) };
}

test('buildYaml emits only enabled libraries with canonical categories', () => {
    const text = service.buildYaml([
        {
            id: '1',
            name: 'My Models',
            enabled: true,
            basePath: 'D:\\Models\\',
            mapping: { checkpoints: 'checkpoints/' }
        },
        { id: '2', name: 'Disabled', enabled: false, basePath: 'D:\\Off', mapping: { loras: 'loras/' } },
        {
            id: '3',
            name: 'Injected',
            enabled: true,
            basePath: 'D:\\Bad',
            mapping: { 'checkpoints\n  base_path: C:\\x': 'x/' }
        }
    ]);
    assert.match(text, /^my_models:\n {2}base_path: "D:\/Models"\n {2}checkpoints: checkpoints\//m);
    assert.ok(!text.includes('disabled'));
    assert.ok(!text.includes('Injected'));
    assert.ok(!text.includes('C:\\x'));
    assert.ok(text.startsWith(service.MANAGED_HEADER));
});

test('buildYaml deduplicates block keys and quotes unsafe paths', () => {
    const text = service.buildYaml([
        { id: '1', name: 'Pack', enabled: true, basePath: 'D:\\A', mapping: { loras: 'loras/' } },
        { id: '2', name: 'pack', enabled: true, basePath: 'D:\\B', mapping: { loras: 'loras/' } },
        { id: '3', name: 'Special', enabled: true, basePath: 'D:\\A: #1', mapping: { vae: 'vae/' } }
    ]);
    assert.match(text, /^pack_2:\n/m);
    assert.match(text, /base_path: "D:\/A: #1"/);
});

test('apply refuses to clobber a hand-authored yaml unless forced', () => {
    const dir = tempComfy();
    try {
        const file = service.yamlPath(dir.comfy);
        fs.writeFileSync(file, 'custom:\n  base_path: /mine\n', 'utf8');
        const refused = service.apply(dir.comfy, [
            { id: '1', name: 'X', enabled: true, basePath: 'D:\\X', mapping: { vae: 'vae/' } }
        ]);
        assert.equal(refused.ok, false);
        assert.equal(refused.code, 'FOREIGN_FILE');
        assert.equal(fs.readFileSync(file, 'utf8'), 'custom:\n  base_path: /mine\n');
        const forced = service.apply(
            dir.comfy,
            [{ id: '1', name: 'X', enabled: true, basePath: 'D:\\X', mapping: { vae: 'vae/' } }],
            { force: true }
        );
        assert.equal(forced.ok, true);
        assert.deepEqual(service.currentBlocks(dir.comfy).blocks, ['x']);
    } finally {
        dir.cleanup();
    }
});

test('buildYaml strips newlines and quotes YAML keywords, numbers and indicators', () => {
    const text = service.buildYaml([
        {
            id: '1',
            name: 'evil\nname: x',
            enabled: true,
            basePath: 'D:/Models\n\nhacked:\n  base_path: /evil',
            mapping: {
                checkpoints: 'yes',
                loras: '-leading-dash',
                vae: 'on',
                upscale_models: '[brackets]',
                embeddings: 'null'
            }
        }
    ]);
    // Physical line count must match a clean single-library document and only ONE
    // `  base_path:` line may exist — newlines in values cannot split YAML nodes.
    const cleanLines = service
        .buildYaml([
            {
                id: '1',
                name: 'evil',
                enabled: true,
                basePath: 'D:/Models',
                mapping: {
                    checkpoints: 'x',
                    loras: 'x',
                    vae: 'x',
                    upscale_models: 'x',
                    embeddings: 'x'
                }
            }
        ])
        .trimEnd()
        .split('\n').length;
    const physicalLines = text.trimEnd().split('\n');
    assert.strictEqual(physicalLines.length, cleanLines, 'no extra YAML lines injected');
    assert.strictEqual(physicalLines.filter((line) => /^ {2}base_path:/.test(line)).length, 1);
    assert.ok(physicalLines.every((line) => !line.trimStart().startsWith('hacked:')));
    assert.match(text, /checkpoints: "yes"/);
    assert.match(text, /loras: "-leading-dash"/);
    assert.match(text, /vae: "on"/);
    assert.match(text, /upscale_models: "\[brackets\]"/);
    assert.match(text, /embeddings: "null"/);
});

test('discover recognises SD-WebUI aliases and nested models/ folders', () => {
    const dir = tempComfy();
    try {
        fs.mkdirSync(path.join(dir.base, 'stable-diffusion'), { recursive: true });
        fs.mkdirSync(path.join(dir.base, 'models', 'Lora'), { recursive: true });
        const mapping = service.discover(dir.base);
        assert.equal(mapping.checkpoints, 'stable-diffusion/');
        assert.equal(mapping.loras, 'models/Lora/');
    } finally {
        dir.cleanup();
    }
});

'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const la = require('../electron/launch-args.cjs');

test('empty / null preset contributes nothing', () => {
    assert.deepStrictEqual(la.buildArgs(null), []);
    assert.deepStrictEqual(la.buildArgs({}), []);
    assert.deepStrictEqual(la.buildEnv({}), {});
});

test('enum options append their full flag text, in fixed order', () => {
    const args = la.buildArgs({
        previewMethod: '--preview-method taesd',
        attn: '--use-sdpa-attention',
        vram: '--lowvram',
        listen: '--listen 0.0.0.0'
    });
    assert.deepStrictEqual(args, [
        '--lowvram',
        '--use-sdpa-attention',
        '--preview-method',
        'taesd',
        '--listen',
        '0.0.0.0'
    ]);
});

test('boolean switches map to flags; cors carries its argument', () => {
    const args = la.buildArgs({ fast: true, deterministic: true, cors: true });
    assert.deepStrictEqual(args, ['--fast', '--deterministic', '--enable-cors', '*']);
});

test('offline mode is env-side, never an argv flag', () => {
    assert.deepStrictEqual(la.buildArgs({ offline: true }), []);
    assert.deepStrictEqual(la.buildEnv({ offline: true }), {
        HF_HUB_OFFLINE: '1',
        TRANSFORMERS_OFFLINE: '1'
    });
});

test('env pairs parse, upper-case keys, malformed dropped', () => {
    assert.deepStrictEqual(la.parseEnvPairs('a=1, BAD KEY=2, NOEQUALS, B = two three'), [
        ['A', '1'],
        ['B', 'two three']
    ]);
});

test('user env can never clobber launcher-critical variables', () => {
    const env = la.buildEnv({ env: 'PATH=C:\\evil,PYTHONUTF8=0,MY_FLAG=1' });
    assert.strictEqual(env.PATH, undefined);
    assert.strictEqual(env.PYTHONUTF8, undefined);
    assert.strictEqual(env.MY_FLAG, '1');
});

test('preview merges customArgs last (hand-written flags win position)', () => {
    const p = la.previewCommand({ vram: '--lowvram' }, '--lowvram-alt');
    assert.strictEqual(
        p.argv,
        'python -s ComfyUI/main.py --windows-standalone-build --lowvram --lowvram-alt'
    );
    assert.strictEqual(p.env, '');
});

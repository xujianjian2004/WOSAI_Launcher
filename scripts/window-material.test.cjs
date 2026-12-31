const test = require('node:test');
const assert = require('node:assert');
const { createWindowMaterial, CHOICES, parseBuild } = require('../electron/window-material.cjs');
const { materialAlpha } = require('../services/theme.ts');

/**
 * The resolver is a pure function of (choice × OS gate × user transparency ×
 * render guard). Every row of that matrix is one assertion here — a wrong turn
 * is a visibly broken window on someone's desktop, and no other test sees it.
 */
function make() {
    const persisted = {};
    const applied = [];
    const material = createWindowMaterial({
        platform: 'win32',
        release: '10.0.26200',
        isSafeUi: () => false,
        read: () => persisted,
        persist: (patch) => Object.assign(persisted, patch),
        setOn: (_win, value) => applied.push(value)
    });
    Object.assign(material, { persisted, applied });
    return material;
}

test('parseBuild understands Windows release strings and rejects junk', () => {
    assert.equal(parseBuild('10.0.26200'), 26200);
    assert.equal(parseBuild('10.0.19045'), 19045);
    assert.equal(parseBuild('6.3.9600'), 0); // major < 10 is not Win11-era
    assert.equal(parseBuild(''), 0);
    assert.equal(parseBuild('garbage'), 0);
});

test('default material is none (solid theme surface)', () => {
    const material = make();
    const info = material.resolve();
    assert.deepEqual(
        {
            requested: info.requested,
            resolved: info.resolved,
            style: info.style,
            active: info.active,
            reason: info.reason
        },
        { requested: 'none', resolved: 'none', style: 'plain', active: false, reason: 'off' }
    );
});

test('liquid rides on acrylic; mica stays explicit', () => {
    const material = make();
    const liquid = material.setRequested('liquid', { isDestroyed: () => false });
    assert.equal(liquid.resolved, 'acrylic', 'only acrylic actually bleeds window content');
    assert.equal(liquid.style, 'liquid');
    const mica = material.setRequested('mica', { isDestroyed: () => false });
    assert.equal(mica.resolved, 'mica');
    assert.equal(mica.style, 'plain', 'mica must not get the specular body');
});

test('old Windows (below 22621) never activates', () => {
    const material = createWindowMaterial({ platform: 'win32', release: '10.0.19045' });
    const info = material.resolve();
    assert.equal(info.active, false);
    assert.equal(info.reason, 'old-windows');
    assert.equal(info.resolved, 'none');
});

test('non-windows platforms are inert', () => {
    const material = createWindowMaterial({ platform: 'darwin', release: '24.0.0' });
    assert.equal(material.resolve().reason, 'not-windows');
});

test('user-off window transparency blocks the material', async () => {
    // Without a probe the DWM default (on) applies once a material is chosen.
    const optimistic = make();
    optimistic.setRequested('liquid', null);
    assert.equal(optimistic.resolve().active, true);

    const off = createWindowMaterial({
        platform: 'win32',
        release: '10.0.26200',
        read: () => ({ material: 'liquid' }),
        probeSetting: async () => false
    });
    await off.probe();
    const info = off.resolve();
    assert.equal(info.active, false);
    assert.equal(info.reason, 'transparency-off');
    assert.equal(info.resolved, 'none');

    const on = createWindowMaterial({
        platform: 'win32',
        release: '10.0.26200',
        read: () => ({ material: 'liquid' }),
        probeSetting: async () => true
    });
    await on.probe();
    assert.equal(on.resolve().active, true);
});

test('render-safe outranks every choice, including a stored one', () => {
    const persisted = { material: 'acrylic' };
    const material = createWindowMaterial({
        platform: 'win32',
        release: '10.0.26200',
        isSafeUi: () => true,
        read: () => persisted
    });
    const info = material.resolve();
    assert.equal(info.active, false);
    assert.equal(info.reason, 'render-safe');
    assert.equal(info.requested, 'acrylic', 'the user choice survives the guard');
});

test('explicit none persists and reports reason off', () => {
    const material = make();
    const fakeWin = { isDestroyed: () => false };
    const info = material.setRequested('none', fakeWin);
    assert.equal(info.resolved, 'none');
    assert.equal(info.reason, 'off');
    assert.equal(material.persisted.material, 'none');
    assert.deepEqual(material.applied, ['none']);
});

test('junk choices are rejected without touching state', () => {
    const material = make();
    for (const junk of ['ext::sh -c whoami', 'MICA', '', null, undefined, 42]) {
        assert.equal(material.setRequested(junk, null), null, `${junk} must be rejected`);
    }
    assert.equal(material.resolve().requested, 'none');
});

test('a stored invalid choice falls back to none', () => {
    const material = createWindowMaterial({
        platform: 'win32',
        release: '10.0.26200',
        read: () => ({ material: '<script>' })
    });
    assert.equal(material.resolve().requested, 'none');
});

test('apply() degrades to none when the native call throws (old shells)', () => {
    const material = createWindowMaterial({
        platform: 'win32',
        release: '10.0.26200',
        setOn: () => {
            throw new Error('setBackgroundMaterial is not a function');
        }
    });
    const info = material.apply({ isDestroyed: () => false });
    assert.equal(info.active, false);
    assert.equal(info.reason, 'api-error');
});

test('strength round-trips: clamped, persisted and reported on every resolve', () => {
    const material = make();
    assert.equal(material.resolve().strength, 0, 'default veil opacity is 0%');
    const info = material.setRequested({ strength: 142 }, { isDestroyed: () => false });
    assert.equal(info.strength, 100, 'values clamp into 0–100');
    assert.equal(material.persisted.materialStrength, 100);
    assert.equal(material.setRequested({ strength: 'wat' }, null), null, 'non-numeric strength is rejected');
    assert.equal(material.setRequested({}, null), null, 'an empty payload changes nothing');
});

test('a stored strength survives restart and junk falls back to the default', () => {
    const kept = createWindowMaterial({
        platform: 'win32',
        release: '10.0.26200',
        read: () => ({ material: 'mica', materialStrength: '55' })
    });
    assert.equal(kept.resolve().strength, 55);
    const junk = createWindowMaterial({
        platform: 'win32',
        release: '10.0.26200',
        read: () => ({ materialStrength: NaN })
    });
    assert.equal(junk.resolve().strength, 0);
});

test('materialAlpha maps strength per polarity, monotonic and bounded', () => {
    const dark0 = materialAlpha(0, true);
    const dark100 = materialAlpha(100, true);
    const light0 = materialAlpha(0, false);
    assert.ok(dark0 <= 0.4, '0% must actually be see-through glass');
    assert.ok(dark100 <= 1 && dark100 > 0.9, '100% is nearly solid but still not "关闭"');
    assert.ok(light0 > dark0, 'light chrome keeps a higher floor than dark');
    for (let s = 1; s <= 100; s += 1) {
        assert.ok(materialAlpha(s, true) >= materialAlpha(s - 1, true), 'dark curve must be monotonic');
        assert.ok(materialAlpha(s, false) >= materialAlpha(s - 1, false), 'light curve must be monotonic');
    }
    assert.equal(materialAlpha(150, true), materialAlpha(100, true), 'out-of-range clamps');
});

test('plain acrylic stays a distinct choice from the liquid body', () => {
    assert.ok(CHOICES.includes('acrylic') && CHOICES.includes('liquid'));
    const material = make();
    const plain = material.setRequested('acrylic', { isDestroyed: () => false });
    assert.equal(plain.resolved, 'acrylic');
    assert.equal(plain.style, 'plain', 'explicit acrylic = raw backdrop, no specular layer');
});

test('a rejected payload never half-mutates the stored choice', () => {
    const material = make();
    assert.equal(material.setRequested({ choice: 'mica', strength: 'wat' }, null), null);
    assert.equal(material.resolve().requested, 'none', 'the in-memory choice must stay untouched');
    assert.equal(material.persisted.material, undefined, 'and nothing may be persisted');
});

test('runtime material switches flip the window base colour with the material', () => {
    const calls = [];
    const material = createWindowMaterial({
        platform: 'win32',
        release: '10.0.26200',
        setOn: (_win, value) => calls.push(['material', value]),
        setColorOn: (_win, color) => calls.push(['color', color]),
        baseColor: () => '#123456'
    });
    const win = { isDestroyed: () => false };
    material.setRequested('mica', win);
    assert.deepEqual(calls, [
        ['color', '#00000000'],
        ['material', 'mica']
    ]);
    calls.length = 0;
    material.setRequested('none', win);
    assert.deepEqual(calls, [
        ['material', 'none'],
        ['color', '#123456']
    ]);
});

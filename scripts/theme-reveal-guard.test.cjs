'use strict';
/* Contract: runThemeReveal commits synchronously and reveals in live DOM.
 * No View Transition is involved — that overlay blocked pointer input for its
 * whole lifecycle and swallowed mid-reveal clicks (the "click twice" bug). */
const test = require('node:test');
const assert = require('node:assert');

function fakeDom() {
    const appended = [];
    const removed = [];
    const el = () => ({
        style: { setProperty() {}, opacity: '' },
        appendChild() {},
        remove() {
            removed.push('x');
        },
        animate() {}
    });
    global.document = {
        documentElement: { style: { setProperty() {} } },
        createElement: el,
        body: {
            appendChild(node) {
                appended.push(node);
            }
        }
    };
    global.window = { innerWidth: 1200, innerHeight: 800 };
    global.getComputedStyle = () => ({ getPropertyValue: () => '26 33 46' });
    // Deliberately NO document.startViewTransition: the reveal must not need it.
    return { appended, removed };
}

const load = async () => {
    delete require.cache[require.resolve('../services/themeFx.ts')];
    return require('../services/themeFx.ts');
};
const FX = { duration: 40, easing: 'linear', feather: 10, rings: [{ width: 10, alpha: 1, trail: 0 }] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('commit happens synchronously, before the function returns', async () => {
    fakeDom();
    const { runThemeReveal } = await load();
    let appliedAt = -1;
    runThemeReveal(
        () => {
            appliedAt = 1;
        },
        { x: 5, y: 5 },
        FX
    );
    assert.strictEqual(appliedAt, 1, 'apply must run inside the click task');
});

test('the curtain is attached to the live DOM (no top layer)', async () => {
    const dom = fakeDom();
    const { runThemeReveal } = await load();
    runThemeReveal(() => {}, { x: 5, y: 5 }, FX);
    assert.strictEqual(dom.appended.length, 1);
    assert.strictEqual(dom.appended[0].className, 'theme-veil');
});

test('the curtain is cleaned up after the animation settles', async () => {
    const dom = fakeDom();
    const { runThemeReveal } = await load();
    runThemeReveal(() => {}, { x: 5, y: 5 }, FX);
    await sleep(FX.duration + 200);
    assert.ok(dom.removed.length >= 1, 'veil must be removed after duration');
});

test('rapid successive clicks each commit immediately (no lost click possible)', async () => {
    fakeDom();
    const { runThemeReveal } = await load();
    const order = [];
    runThemeReveal(() => order.push('A'), { x: 1, y: 1 }, FX);
    runThemeReveal(() => order.push('B'), { x: 2, y: 2 }, FX);
    runThemeReveal(() => order.push('C'), { x: 3, y: 3 }, FX);
    assert.deepStrictEqual(order, ['A', 'B', 'C']);
});

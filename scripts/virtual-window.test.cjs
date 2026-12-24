'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { computeWindow, estimateRowHeight } = require('../services/virtualWindow.ts');

const uniform = (h) => () => h;

test('top of list: window starts at 0 with no top padding', () => {
    // 1000 rows × 24px, viewport 480px at scrollTop 0
    const w = computeWindow(1000, 0, 480, uniform(24), 10);
    assert.equal(w.start, 0);
    assert.equal(w.padTop, 0);
    // rows 0..(viewport rows + overscan)
    assert.ok(w.end >= 20 && w.end <= 35, 'end covers viewport + overscan, got ' + w.end);
    assert.ok(w.padBottom > 0);
});

test('scrolled middle: window brackets the viewport with overscan', () => {
    // scrollTop = 500*24 = 12000 → visible row 500..520
    const w = computeWindow(1000, 12000, 480, uniform(24), 10);
    assert.equal(w.start, 490);
    assert.equal(w.padTop, 490 * 24);
    assert.ok(w.end >= 520 && w.end <= 540, 'got ' + w.end);
});

test('bottom of list: window reaches the last row, no bottom padding', () => {
    const total = 1000 * 24;
    const w = computeWindow(1000, total - 480, 480, uniform(24), 10);
    assert.equal(w.end, 1000);
    assert.equal(w.padBottom, 0);
    assert.ok(w.start < 980);
});

test('variable heights: measured rows shift the window correctly', () => {
    // first 100 rows are 100px each (wrapped), rest 24px
    const h = (i) => (i < 100 ? 100 : 24);
    const w = computeWindow(1000, 100 * 100 - 200, 480, h, 5); // scrolled to row ~98
    assert.ok(w.start <= 93 && w.start >= 88, 'start near row 93, got ' + w.start);
    assert.equal(w.padTop, w.start * 100);
});

test('empty list yields an empty window', () => {
    const w = computeWindow(0, 0, 480, uniform(24));
    assert.deepEqual(w, { start: 0, end: 0, padTop: 0, padBottom: 0 });
});

test('zero viewport yields an empty window', () => {
    const w = computeWindow(500, 0, 0, uniform(24));
    assert.deepEqual(w, { start: 0, end: 0, padTop: 0, padBottom: 0 });
});

test('window never exceeds the row count', () => {
    const w = computeWindow(5, 0, 480, uniform(24), 10);
    assert.equal(w.start, 0);
    assert.equal(w.end, 5);
    assert.equal(w.padTop, 0);
    assert.equal(w.padBottom, 0);
});

test('estimateRowHeight grows with wrapped lines', () => {
    const one = estimateRowHeight(50);
    const many = estimateRowHeight(50 + 110 * 3); // 4 lines at 110 chars
    assert.ok(many > one * 2);
});

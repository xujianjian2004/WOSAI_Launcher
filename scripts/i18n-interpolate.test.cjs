'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { interpolate } = require('../i18n/interpolate.ts');

test('interpolate replaces values literally even when they contain $ patterns', () => {
    assert.strictEqual(
        interpolate('路径：{{path}}，重复 {{path}}', { path: "C:\\$&models$`$'$$" }),
        "路径：C:\\$&models$`$'$$，重复 C:\\$&models$`$'$$"
    );
    assert.strictEqual(interpolate('版本 {{v}} 数量 {{n}}', { v: 1.5, n: 0 }), '版本 1.5 数量 0');
});

test('interpolate keeps unknown placeholders untouched and passes through without params', () => {
    assert.strictEqual(interpolate('{{known}}/{{unknown}}', { known: 'ok' }), 'ok/{{unknown}}');
    assert.strictEqual(interpolate('原始文本'), '原始文本');
});

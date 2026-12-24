'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { errorMessage, resolveError } = require('../services/errorText.ts');

test('errorMessage unwraps Electron IPC invoke error prefixes and plain Errors', () => {
    assert.strictEqual(
        errorMessage(
            new Error("Error invoking remote method 'start-comfy': Error: 未找到可用的 Python 解释器")
        ),
        '未找到可用的 Python 解释器'
    );
    assert.strictEqual(
        errorMessage(new Error("Error invoking remote method 'stop-comfy': 停止失败")),
        '停止失败'
    );
    assert.strictEqual(errorMessage(new Error('普通错误')), '普通错误');
    assert.strictEqual(errorMessage('字符串错误'), '字符串错误');
    assert.strictEqual(errorMessage({ message: '对象消息' }), '对象消息');
});

test('resolveError falls back when the key is missing', () => {
    const t = (key) => (key === 'group.KNOWN' ? '已知错误' : key);
    assert.strictEqual(resolveError('group', 'KNOWN', 'fallback', t), '已知错误');
    assert.strictEqual(resolveError('group', 'UNKNOWN', 'fallback', t), 'fallback');
    assert.strictEqual(resolveError('group', '', 'fallback', t), 'fallback');
});

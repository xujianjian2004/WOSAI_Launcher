'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { decodeBuffer, createLineDecoder, sanitizeLogText } = require('../electron/encoding.cjs');

const utf8 = (value) => Buffer.from(value, 'utf8');
// Buffer.from() has no GBK encoder in Node; these bytes were produced with
// the Windows-936 code page (the encoding used by cmd.exe error messages).
const gbkBytes = (hex) => Buffer.from(hex.replaceAll('-', ''), 'hex');
const SOX_ERROR = gbkBytes(
    '27-73-6F-78-27-20-B2-BB-CA-C7-C4-DA-B2-BF-BB-F2-CD-E2-B2-BF-C3-FC-C1-EE-A3-AC-D2-B2-B2-BB-CA-C7-BF-C9-D4-CB-D0-D0-B5-C4-B3-CC-D0-F2'
);
const SHORT_ERROR = gbkBytes('B2-BB-CA-C7-C4-DA-B2-BF-BB-F2-CD-E2-B2-BF-C3-FC-C1-EE');

test('UTF-8 and GBK buffers are decoded correctly', () => {
    assert.equal(decodeBuffer(utf8('石头版ComfyUI')), '石头版ComfyUI');
    assert.equal(decodeBuffer(SHORT_ERROR), '不是内部或外部命令');
    assert.equal(decodeBuffer(Buffer.alloc(0)), '');
});

test('a UTF-8 line split across chunks is decoded once, at the newline', () => {
    const decoder = createLineDecoder();
    const line = utf8('Python 版本: 中文\n结束');

    assert.deepEqual(decoder.push(line.subarray(0, 7)), []); // split mid-character
    assert.deepEqual(decoder.push(line.subarray(7)), ['Python 版本: 中文']);
    assert.deepEqual(decoder.flush(), ['结束']);
});

test('GBK error message from a Windows child process is readable', () => {
    const decoder = createLineDecoder();
    const chunk = Buffer.concat([utf8('torch 2.13.0\n'), SOX_ERROR, utf8('\n')]);
    assert.deepEqual(decoder.push(chunk), ['torch 2.13.0', "'sox' 不是内部或外部命令，也不是可运行的程序"]);
    assert.deepEqual(decoder.flush(), []);
});

test('sanitizeLogText removes the emoji and box-drawing glyphs that render as □? in the monospace console', () => {
    assert.equal(sanitizeLogText('✅ 加载成功'), '[OK] 加载成功');
    assert.equal(sanitizeLogText('❌ 加载失败'), '[X] 加载失败');
    // Variation selectors are invisible modifiers for the preceding character
    // and are dropped together with the glyph they decorate.
    assert.equal(sanitizeLogText('ℹ️ 提示'), '[i] 提示');
    assert.equal(sanitizeLogText('⚠️ 警告'), '[!] 警告');
});

test('sanitizeLogText converts box-drawing table borders to ASCII', () => {
    const raw = '╔══╦══╗\n║ a ║ b ║\n╚══╩══╝';
    const clean = sanitizeLogText(raw);
    assert.ok(clean.includes('+'));
    assert.ok(clean.includes('-'));
    assert.ok(clean.includes('|'));
    assert.ok(!/[╔╗╚╝═║╦╩]/.test(clean));
});

test('sanitizeLogText strips ANSI colour codes, U+FFFD and supplementary-plane emoji while keeping Chinese text', () => {
    // 🎯 U+1F3AF, 💡 U+1F4A1 are surrogate pairs; ⚠ U+26A0 is BMP; [32m... is ANSI.
    const raw = '\u001B[32m[INFO]\u001B[0m 🎯💡 石头版ComfyUI，中文：全角';
    const clean = sanitizeLogText(raw);
    assert.ok(clean.includes('石头版'));
    assert.ok(clean.includes('ComfyUI'));
    assert.ok(clean.includes('，中文：全角'));
    assert.ok(!/\u001B/.test(clean));
    assert.ok(!/\uFFFD/.test(clean));
    assert.ok(!/\uD83C[\uDFAF\uDFA1]/.test(clean));
});

test('sanitizeLogText never crashes on empty, null, or plain ASCII input', () => {
    assert.equal(sanitizeLogText(''), '');
    assert.equal(sanitizeLogText(null), '');
    assert.equal(sanitizeLogText(undefined), '');
    assert.equal(sanitizeLogText('plain ASCII 123'), 'plain ASCII 123');
});

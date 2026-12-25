'use strict';

const { execFile } = require('child_process');

const MIB = 1024 * 1024;

function run(exe, args, timeoutMs = 4000) {
    return new Promise((resolve) => {
        execFile(
            exe,
            args,
            { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 },
            (error, stdout) => {
                resolve(error ? null : String(stdout || '').trim());
            }
        );
    });
}

function cleanInventoryLabel(value) {
    const text = String(value == null ? '' : value)
        .replace(/\s+/g, ' ')
        .trim();
    if (!text) return '';
    if (/^(unknown|not specified|default string|none|n\/a|to be filled by o\.e\.m\.?|oem)$/i.test(text))
        return '';
    return text;
}

module.exports = { MIB, run, cleanInventoryLabel };

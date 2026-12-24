'use strict';

/**
 * Decoders for ComfyUI subprocess output.
 *
 * Python is launched with PYTHONIOENCODING=utf-8, but custom nodes also run
 * external Windows commands (sox, ffmpeg, git, ...) whose messages use the
 * system ANSI code page (GBK on Simplified Chinese Windows). Decoding those
 * bytes as UTF-8 produces "??" / U+FFFD garbage in the launcher console.
 *
 * Each line is decoded independently: try strict UTF-8 first, then GBK when
 * the bytes are not valid UTF-8. Newline bytes cannot occur inside a UTF-8
 * continuation sequence or a GBK trail byte, so splitting on 0x0A is safe.
 */

let gbkDecoder;
try {
    gbkDecoder = new TextDecoder('gbk');
} catch (_error) {
    // Node built without full ICU: fall back to a lossless single-byte mapping.
    gbkDecoder = new TextDecoder('latin1');
}

const strictUtf8Decoder = new TextDecoder('utf-8', { fatal: true });

function decodeBuffer(buffer) {
    if (!buffer || !buffer.length) return '';
    try {
        return strictUtf8Decoder.decode(buffer);
    } catch (_error) {
        return gbkDecoder.decode(buffer);
    }
}

/**
 * Create an incremental line decoder. `push(chunk)` returns complete lines;
 * `flush()` returns the last unterminated line.
 */
function createLineDecoder() {
    let pending = Buffer.alloc(0);

    function drain(includePartial) {
        const lines = [];
        let start = 0;
        for (let index = 0; index < pending.length; index++) {
            if (pending[index] === 0x0a) {
                lines.push(decodeBuffer(pending.subarray(start, index)).replace(/\r$/, ''));
                start = index + 1;
            }
        }
        pending = pending.subarray(start);
        if (includePartial && pending.length) {
            lines.push(decodeBuffer(pending).replace(/\r$/, ''));
            pending = Buffer.alloc(0);
        }
        return lines;
    }

    return {
        push(chunk) {
            pending = Buffer.concat([pending, chunk]);
            return drain(false);
        },
        flush() {
            return drain(true);
        }
    };
}

// ComfyUI writes ANSI colour codes such as ESC[32m[INFO]ESC[0m. The launcher
// console renders plain text, so strip the control sequences before display.
const ANSI_PATTERN = /\u001B(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001B]*(?:\u0007|\u001B\\)|[@-Z\\-_])/g;

function stripAnsi(value) {
    return String(value).replace(ANSI_PATTERN, '');
}

/**
 * The launcher log console uses a monospace font (Consolas / Cascadia Mono on
 * Windows) that has no glyphs for the emoji and box-drawing characters ComfyUI
 * and several custom nodes print on startup (`✅`, `ℹ️`, `❌`, `╔═╗║╚╝`, 🎯💡🔧…).
 * Those unrenderable code points are shown as "□?" tofu boxes.
 *
 * `sanitizeLogText` keeps the log readable in that console without hiding any
 * real information: Chinese text and full-width punctuation are left untouched,
 * box-drawing table borders are mapped to their ASCII equivalents, a handful of
 * status glyphs are replaced with short ASCII tags, and every remaining
 * symbol / emoji / invisible joiner is dropped. This only affects the launcher's
 * own rendering; the on-disk ComfyUI log files are never modified.
 */

// Order matters: these ASCII stand-ins are applied before the generic symbol
// strip below, so they survive and give the log a usable, monospace-safe marker.
const GLYPH_MAP = {
    '\u2705': ' [OK] ', // ✅ WHITE HEAVY CHECK MARK
    '\u2714': ' [OK] ',
    '\u2611': ' [OK] ', // ✔ ☑
    '\u274C': ' [X] ',
    '\u2716': ' [X] ',
    '\u2718': ' [X] ',
    '\u2612': ' [X] ', // ❌ ✖ ✗ ☒
    '\u2139': ' [i] ',
    '\u24D8': ' [i] ', // ℹ ⓘ
    '\u26A0': ' [!] ',
    '\u26A1': ' [!] ', // ⚠ ⚡
    '\u2728': ' * ',
    '\u{1F3AF}': ' > ', // ✨ 🎯  (must be a code-point escape; \u1F3AF is U+1F3A + 'F')
    // Box-drawing table borders -> ASCII, so separator lines stay aligned.
    '\u2550': '-',
    '\u2551': '|',
    '\u2554': '+',
    '\u2557': '+',
    '\u255A': '+',
    '\u255D': '+',
    '\u2552': '+',
    '\u2553': '+',
    '\u2555': '+',
    '\u2556': '+',
    '\u2558': '+',
    '\u2559': '+',
    '\u255B': '+',
    '\u255C': '+',
    '\u255E': '+',
    '\u255F': '+',
    '\u2560': '+',
    '\u2561': '+',
    '\u2562': '+',
    '\u2563': '+',
    '\u2500': '-',
    '\u2502': '|',
    '\u250C': '+',
    '\u2510': '+',
    '\u2514': '+',
    '\u2518': '+',
    '\u251C': '+',
    '\u2524': '+',
    '\u252C': '+',
    '\u2534': '+',
    '\u253C': '+',
    '\u256D': '+',
    '\u256E': '+',
    '\u256F': '+',
    '\u2570': '+',
    '\u250E': '+',
    '\u250F': '+',
    '\u2512': '+',
    '\u2513': '+',
    '\u2516': '+',
    '\u2517': '+',
    '\u251A': '+',
    '\u251B': '+',
    '\u251E': '+',
    '\u251F': '+',
    '\u2522': '+',
    '\u2523': '+',
    '\u2526': '+',
    '\u2527': '+',
    '\u252A': '+',
    '\u252B': '+',
    '\u252E': '+',
    '\u252F': '+',
    '\u2536': '+',
    '\u2537': '+',
    '\u253A': '+',
    '\u253B': '+',
    '\u253E': '+',
    '\u253F': '+',
    '\u2542': '+',
    '\u2543': '+',
    '\u2546': '+',
    '\u2547': '+',
    '\u254A': '+',
    '\u254B': '+',
    '\u2549': '+',
    '\u2548': '+',
    '\u2544': '+',
    '\u2545': '+',
    '\u254C': '+',
    '\u254D': '+'
};

// Everything left after GLYPH_MAP: invisible joiners/variation selectors,
// arrows, misc technical + symbols, dingbats, geometric shapes and the
// supplementary emoji planes. Chinese ideographs (U+4E00-U+9FFF), CJK
// punctuation (U+3000-U+303F) and full-width forms (U+FF00-U+FF65) are
// intentionally NOT included, so they keep rendering normally.
const DROP_PATTERN =
    /[\uFFFD\u200B-\u200F\u2060\u2028\u2029\uFE00-\uFE0F\u2190-\u2BFF\u31C0-\u31EF\u3200-\u33FF\u{1F000}-\u{1FBFF}]/gu;

function sanitizeLogText(value) {
    if (value == null) return '';
    let text = stripAnsi(value);
    for (const [glyph, replacement] of Object.entries(GLYPH_MAP)) {
        if (text.includes(glyph)) text = text.split(glyph).join(replacement);
    }
    text = text.replace(DROP_PATTERN, '');
    // Collapse whitespace runs introduced by removed glyphs, drop trailing
    // spaces on every line, and trim the overall value so a leading status
    // glyph does not leave a stray indent in the console.
    return text
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/[ \t]+$/gm, '')
        .trim();
}

module.exports = { decodeBuffer, createLineDecoder, stripAnsi, sanitizeLogText };

'use strict';

/**
 * Canonical JSON — the byte-exact serialisation the update manifest is signed
 * over and verified against.
 *
 * The signing side lives under scripts/ (a dev/CI tool) and the verifying side
 * under electron/ (runtime), so the rule was previously written out twice. If
 * the two ever diverge, every release fails signature verification with no
 * obvious cause — hence one definition, required by both.
 *
 * Rules: object keys in lexicographic order, no insignificant whitespace, and
 * UTF-8 without escaping non-ASCII (so Chinese text stays readable).
 *
 * Dependency-free by design: it must stay loadable from both a build script and
 * the packaged main process.
 */

function canonicalJson(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
    const keys = Object.keys(value).sort();
    const body = keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',');
    return `{${body}}`;
}

module.exports = { canonicalJson };

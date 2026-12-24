'use strict';

/**
 * Network guard shared by every main-process fetch (net-fetch.cjs applies it):
 *
 *  - assertSafeUrl  — SSRF posture: http/https only, and no private / loopback /
 *    link-local / CGNAT / multicast literals. The launcher fetches GitHub, PyPI
 *    and registry content; nothing legitimate lives on an internal address, and
 *    user-supplied URLs (mirrors, announcement feeds) must not become a proxy
 *    into the LAN. Callers that DO mean to talk to localhost (the ComfyUI API)
 *    opt out with allowInternal.
 *  - errorPageHint  — mirrors answer "200 OK" with an HTML error page often
 *    enough that content sniffing belongs in one place, not per download site.
 *  - sha256Hex      — one implementation of the integrity hash.
 */

const crypto = require('crypto');

const BLOCKED_NAMES = new Set(['localhost', 'ip6-localhost', 'ip6-loopback', 'metadata.google.internal']);

function isPrivateIPv4(host) {
    const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return false;
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 0 || a === 10 || a === 127) return true; // unspecified / private / loopback
    if (a === 169 && b === 254) return true; // link-local
    if (a === 172 && b >= 16 && b <= 31) return true; // private range
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
}

/** Expand an IPv6 literal (brackets already stripped) to its eight 16-bit groups. */
function ipv6Groups(literal) {
    const [addr] = literal.split('%');
    const halves = addr.split('::');
    if (halves.length > 2) return null;
    const parse = (list) => {
        const out = [];
        for (const item of list) {
            if (item.includes('.')) {
                const m = item.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
                if (!m) return null;
                out.push((Number(m[1]) << 8) | Number(m[2]), (Number(m[3]) << 8) | Number(m[4]));
            } else if (/^[0-9a-f]{1,4}$/.test(item)) {
                out.push(parseInt(item, 16));
            } else {
                return null;
            }
        }
        return out;
    };
    const head = parse(halves[0] ? halves[0].split(':') : []);
    const tail = halves.length === 2 ? parse(halves[1] ? halves[1].split(':') : []) : [];
    if (!head || !tail) return null;
    if (halves.length === 1) return head.length === 8 ? head : null;
    const fill = 8 - head.length - tail.length;
    return fill < 0 ? null : [...head, ...new Array(fill).fill(0), ...tail];
}

/** The IPv4 address embedded in a mapped / compatible / NAT64 / 6to4 literal ('' when none). */
function embeddedIPv4(g) {
    const zero = (from, to) => g.slice(from, to).every((value) => value === 0);
    let hi = -1;
    let lo = -1;
    if (zero(0, 5) && g[5] === 0xffff)
        [hi, lo] = [g[6], g[7]]; // ::ffff:a.b.c.d
    else if (zero(0, 6))
        [hi, lo] = [g[6], g[7]]; // ::a.b.c.d (deprecated)
    else if (g[0] === 0x0064 && g[1] === 0xff9b && zero(2, 6))
        [hi, lo] = [g[6], g[7]]; // 64:ff9b::/96 (NAT64)
    else if (g[0] === 0x2002) [hi, lo] = [g[1], g[2]]; // 2002:a.b.c.d::/16 (6to4)
    if (hi < 0) return '';
    return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
}

function isPrivateIPv6(host) {
    if (!host.includes(':')) return false;
    const h = host.replace(/^\[|\]$/g, '').toLowerCase();
    if (h === '::' || h === '::1') return true;
    if (h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) return true; // link-local / ULA
    if (h.startsWith('ff')) return true; // multicast
    const mapped = h.match(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/); // ::ffff:1.2.3.4
    if (mapped && isPrivateIPv4(mapped[0])) return true;
    // WHATWG URL serialises IPv4-mapped / NAT64 / 6to4 literals in HEX form
    // ([::ffff:127.0.0.1] → [::ffff:7f00:1]), which the dotted-quad regex above
    // cannot see: expand the literal and test the embedded IPv4 address.
    const groups = ipv6Groups(h);
    if (groups) {
        const embedded = embeddedIPv4(groups);
        if (embedded && isPrivateIPv4(embedded)) return true;
    }
    return false;
}

function isPrivateHost(hostname) {
    const host = String(hostname || '')
        .toLowerCase()
        .replace(/\.$/, '');
    if (!host) return true;
    if (BLOCKED_NAMES.has(host) || host.endsWith('.localhost')) return true;
    return isPrivateIPv4(host) || isPrivateIPv6(host);
}

/** Throws Error with code SSRF_BLOCKED / BAD_PROTOCOL; returns the URL object. */
function assertSafeUrl(input, { allowInternal = false } = {}) {
    let url;
    try {
        url = new URL(String(input));
    } catch (_error) {
        throw Object.assign(new Error(`无效地址：${input}`), { code: 'BAD_URL' });
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw Object.assign(new Error(`仅支持 http/https 地址：${url.protocol}`), { code: 'BAD_PROTOCOL' });
    }
    if (!allowInternal && isPrivateHost(url.hostname)) {
        throw Object.assign(new Error(`已拒绝访问内网/本机地址：${url.hostname}`), { code: 'SSRF_BLOCKED' });
    }
    return url;
}

/**
 * A mirror that answers 200 with HTML/empty is a failure, not a payload.
 * Returns a short reason, or '' when the head looks like real content.
 */
function errorPageHint({ contentType = '', head = Buffer.alloc(0), minLength = 1 } = {}) {
    if (head.length < minLength) return `内容过小（${head.length} 字节），疑似错误页`;
    const type = String(contentType).toLowerCase();
    const text = head.subarray(0, 512).toString('utf8').trimStart().toLowerCase();
    if (type.includes('text/html') || text.startsWith('<!doctype html') || text.startsWith('<html')) {
        return '返回的是 HTML 页面而非文件（疑似镜像错误页）';
    }
    return '';
}

const MAGIC = {
    zip: (buf) => buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04,
    exe: (buf) => buf.length >= 2 && buf[0] === 0x4d && buf[1] === 0x5a,
    gzip: (buf) => buf.length >= 3 && buf[0] === 0x1f && buf[1] === 0x8b
};

function sha256Hex(buffer) {
    return crypto.createHash('sha256').update(buffer).digest('hex');
}

module.exports = { isPrivateHost, assertSafeUrl, errorPageHint, sha256Hex, MAGIC };

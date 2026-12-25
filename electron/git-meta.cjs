'use strict';

/**
 * Read a repository's HEAD commit metadata straight from .git files — no git
 * process spawn. list() used to pay one `git log` spawn per custom node (108
 * spawns on a real install, ~15-30 ms each under antivirus scanning); this
 * resolves HEAD -> ref -> commit object from loose refs / packed-refs and
 * loose or packed objects (pack idx v2 + delta chains), all as async fs.
 *
 * Any repo shape we cannot fully parse (midx, weird alternates, shallow
 * quirks) returns null so callers fall back to the git spawn path.
 *
 * Output mirrors readGitInfo's `%h %cI %s %D` fields: { hash, branch, iso, message }.
 */

const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');

const TYPE_NAMES = { 1: 'commit', 2: 'tree', 3: 'blob', 4: 'tag' };

async function readText(p) {
    try {
        return await fsp.readFile(p, 'utf8');
    } catch (_e) {
        return null;
    }
}

async function resolveGitDirs(repoDir) {
    const direct = path.join(repoDir, '.git');
    const asText = await readText(direct);
    if (asText !== null) {
        const m = asText.match(/^gitdir:\s*(.+)\s*$/m);
        if (!m) return null;
        let gitDir = m[1].trim();
        if (!path.isAbsolute(gitDir)) gitDir = path.resolve(repoDir, gitDir);
        let commonDir = gitDir;
        const cd = await readText(path.join(gitDir, 'commondir'));
        if (cd) commonDir = path.resolve(gitDir, cd.trim());
        return { gitDir, commonDir };
    }
    try {
        const st = await fsp.stat(direct);
        return st.isDirectory() ? { gitDir: direct, commonDir: direct } : null;
    } catch (_e) {
        return null;
    }
}

async function readHead(gitDir) {
    const head = await readText(path.join(gitDir, 'HEAD'));
    if (!head) return null;
    const t = head.trim();
    if (t.startsWith('ref:')) return { ref: t.slice(4).trim() };
    if (/^[0-9a-f]{40}$/.test(t)) return { hash: t };
    return null;
}

async function resolveRef(dirs, ref) {
    for (const base of [dirs.commonDir, dirs.gitDir]) {
        const loose = await readText(path.join(base, ref));
        if (loose) {
            const h = loose.trim();
            if (/^[0-9a-f]{40}$/.test(h)) return h;
        }
    }
    for (const base of [dirs.commonDir, dirs.gitDir]) {
        const packed = await readText(path.join(base, 'packed-refs'));
        if (!packed) continue;
        for (const line of packed.split('\n')) {
            const t = line.trim();
            if (!t || t.startsWith('#') || t.startsWith('^')) continue;
            const sp = t.indexOf(' ');
            if (sp === -1) continue;
            if (t.slice(sp + 1) === ref && /^[0-9a-f]{40}$/.test(t.slice(0, sp))) return t.slice(0, sp);
        }
    }
    return null;
}

async function readLooseObject(commonDir, sha) {
    let buf;
    try {
        buf = await fsp.readFile(path.join(commonDir, 'objects', sha.slice(0, 2), sha.slice(2)));
    } catch (_e) {
        return null;
    }
    const inflated = zlib.inflateSync(buf);
    const nul = inflated.indexOf(0);
    if (nul === -1) return null;
    const header = inflated.subarray(0, nul).toString('latin1');
    const sp = header.indexOf(' ');
    if (sp === -1) return null;
    return { type: header.slice(0, sp), content: inflated.subarray(nul + 1) };
}

async function listPacks(commonDir) {
    let names;
    try {
        names = await fsp.readdir(path.join(commonDir, 'objects', 'pack'));
    } catch (_e) {
        return [];
    }
    return names
        .filter((n) => n.endsWith('.idx'))
        .map((n) => ({
            idxPath: path.join(commonDir, 'objects', 'pack', n),
            packPath: path.join(commonDir, 'objects', 'pack', n.replace(/\.idx$/, '.pack')),
            idx: null, // lazily parsed buffer
            fh: null, // lazily opened pack handle
            packSize: null
        }));
}

/** Binary-search an idx v2 for a sha; returns the pack offset or null. */
async function findInPack(pack, shaBuf) {
    if (!pack.idx) {
        try {
            pack.idx = await fsp.readFile(pack.idxPath);
        } catch (_e) {
            return null;
        }
        const i = pack.idx;
        if (
            i.length < 8 + 256 * 4 ||
            i[0] !== 0xff ||
            i[1] !== 0x74 ||
            i[2] !== 0x4f ||
            i[3] !== 0x63 ||
            i.readUInt32BE(4) !== 2
        ) {
            pack.idx = false; // v1 or malformed — never retry
        }
    }
    if (pack.idx === false) return null;
    const idx = pack.idx;
    const first = shaBuf[0];
    let lo = first === 0 ? 0 : idx.readUInt32BE(8 + (first - 1) * 4);
    let hi = idx.readUInt32BE(8 + first * 4) - 1;
    const count = idx.readUInt32BE(8 + 255 * 4);
    const shaStart = 8 + 256 * 4;
    const offStart = shaStart + count * 20 + count * 4;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const cmp = Buffer.compare(shaBuf, idx.subarray(shaStart + mid * 20, shaStart + mid * 20 + 20));
        if (cmp === 0) {
            let off = idx.readUInt32BE(offStart + mid * 4);
            if (off & 0x80000000) {
                const bigStart = offStart + count * 4;
                off = Number(idx.readBigUInt64BE(bigStart + (off & 0x7fffffff) * 8));
            }
            return off;
        }
        if (cmp < 0) hi = mid - 1;
        else lo = mid + 1;
    }
    return null;
}

async function readSlice(fh, position, length) {
    const buf = Buffer.allocUnsafe(length);
    const { bytesRead } = await fh.read(buf, 0, length, position);
    return buf.subarray(0, bytesRead);
}

/** Inflate the zlib stream starting at position, growing the read window as needed. */
async function inflateFrom(fh, position) {
    let length = 4096;
    for (let attempt = 0; attempt < 8; attempt++) {
        const raw = await readSlice(fh, position, length);
        if (!raw.length) return null;
        try {
            return zlib.inflateSync(raw);
        } catch (_e) {
            if (raw.length < length) return null; // hit EOF: genuinely corrupt, not truncated
            length *= 4;
        }
    }
    return null;
}

/** Apply a git binary delta to its base. */
function applyDelta(base, delta) {
    let pos = 0;
    const varint = () => {
        let v = 0,
            s = 0,
            b;
        do {
            b = delta[pos++];
            v |= (b & 0x7f) << s;
            s += 7;
        } while (b & 0x80);
        return v;
    };
    varint(); // base size
    const out = Buffer.allocUnsafe(varint()); // result size
    let op = 0;
    while (pos < delta.length) {
        const c = delta[pos++];
        if (c & 0x80) {
            let cpOff = 0,
                cpLen = 0;
            for (let i = 0; i < 4; i++) if (c & (1 << i)) cpOff |= delta[pos++] << (i * 8);
            for (let i = 0; i < 3; i++) if (c & (16 << i)) cpLen |= delta[pos++] << (i * 8);
            if (!cpLen) cpLen = 0x10000;
            base.copy(out, op, cpOff, cpOff + cpLen);
            op += cpLen;
        } else if (c) {
            delta.copy(out, op, pos, pos + c);
            op += c;
            pos += c;
        } else {
            return null;
        }
    }
    return out.subarray(0, op);
}

async function readPackEntry(pack, offset, ctx, depth) {
    if (depth > 16 || offset < 0) return null;
    if (!pack.fh) {
        try {
            pack.fh = await fsp.open(pack.packPath, 'r');
            pack.packSize = (await pack.fh.stat()).size;
            ctx.openHandles.push(pack.fh);
        } catch (_e) {
            return null;
        }
    }
    const head = await readSlice(pack.fh, offset, 48);
    if (head.length < 2) return null;
    let pos = 0;
    let b = head[pos++];
    const type = (b >> 4) & 7;
    let _size = b & 0x7f,
        shift = 7;
    while (b & 0x80) {
        b = head[pos++];
        _size |= (b & 0x7f) << shift;
        shift += 7;
    }
    if (TYPE_NAMES[type]) {
        const content = await inflateFrom(pack.fh, offset + pos);
        return content ? { type: TYPE_NAMES[type], content } : null;
    }
    if (type === 6) {
        // OFS_DELTA — continuation-encoded negative offset
        let value = 0;
        b = head[pos++];
        value = b & 0x7f;
        while (b & 0x80) {
            b = head[pos++];
            value = ((value + 1) << 7) | (b & 0x7f);
        }
        const base = await readPackEntry(pack, offset - value, ctx, depth + 1);
        if (!base) return null;
        const d = await inflateFrom(pack.fh, offset + pos);
        if (!d) return null;
        const content = applyDelta(base.content, d);
        return content ? { type: base.type, content } : null;
    }
    if (type === 7) {
        // REF_DELTA — 20-byte base sha
        let shaBuf = head.subarray(pos, pos + 20);
        if (shaBuf.length < 20) shaBuf = await readSlice(pack.fh, offset + pos, 20);
        pos += 20;
        const base = await readObjectBySha(shaBuf.toString('hex'), ctx, depth + 1);
        if (!base) return null;
        const d = await inflateFrom(pack.fh, offset + pos);
        if (!d) return null;
        const content = applyDelta(base.content, d);
        return content ? { type: base.type, content } : null;
    }
    return null;
}

async function readObjectBySha(sha, ctx, depth) {
    const loose = await readLooseObject(ctx.commonDir, sha);
    if (loose) return loose;
    const shaBuf = Buffer.from(sha, 'hex');
    for (const pack of ctx.packs) {
        const offset = await findInPack(pack, shaBuf);
        if (offset !== null) return readPackEntry(pack, offset, ctx, depth);
    }
    return null;
}

function parseCommit(content) {
    const text = content.toString('utf8');
    const cm = text.match(/^committer [^\n]*?> (\d{9,11}) ([+-]\d{4})$/m);
    if (!cm) return null;
    const nl = text.indexOf('\n\n');
    // git's %s is the first PARAGRAPH with interior newlines folded into spaces.
    const body = nl >= 0 ? text.slice(nl + 2) : text;
    const para = body.split('\n\n', 1)[0];
    const subject = para
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .join(' ');
    return { epoch: Number(cm[1]), tz: cm[2], subject };
}

/** Rebuild git's `%cI` strict ISO (commit's own timezone), not local time. */
function isoWithOffset(epoch, tz) {
    const sign = tz[0],
        hh = tz.slice(1, 3),
        mm = tz.slice(3, 5);
    const offsetSec = (Number(hh) * 3600 + Number(mm) * 60) * (sign === '-' ? -1 : 1);
    const local = new Date((epoch + offsetSec) * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    return (
        `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}` +
        `T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}${sign}${hh}:${mm}`
    );
}

/**
 * Returns { hash, branch, iso, message } for repoDir's HEAD commit,
 * or null when the repo layout is not directly readable (caller falls back).
 */
async function readGitMeta(repoDir) {
    let ctx;
    try {
        const dirs = await resolveGitDirs(repoDir);
        if (!dirs) return null;
        const head = await readHead(dirs.gitDir);
        if (!head) return null;
        let hash,
            branch = 'HEAD';
        if (head.hash) {
            hash = head.hash;
        } else {
            hash = await resolveRef(dirs, head.ref);
            if (!hash) return null;
            const m = head.ref.match(/^refs\/heads\/(.+)$/);
            branch = m ? m[1] : head.ref;
        }
        ctx = { commonDir: dirs.commonDir, packs: await listPacks(dirs.commonDir), openHandles: [] };
        const obj = await readObjectBySha(hash, ctx, 0);
        if (!obj || obj.type !== 'commit') return null;
        const c = parseCommit(obj.content);
        if (!c) return null;
        // hash stays the 7-char display form every caller expects; fullHash is
        // the untruncated commit sha for consumers that must pin/checkout.
        return {
            hash: hash.slice(0, 7),
            fullHash: hash,
            branch,
            iso: isoWithOffset(c.epoch, c.tz),
            message: c.subject
        };
    } catch (_e) {
        return null;
    } finally {
        if (ctx)
            for (const h of ctx.openHandles) {
                try {
                    await h.close();
                } catch (_e) {
                    /* ignore */
                }
            }
    }
}

module.exports = { readGitMeta };

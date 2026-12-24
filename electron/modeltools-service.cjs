'use strict';

/**
 * Model tools (Astral-style tool_scan_duplicate_models / modelmeta_*):
 *
 *  - Duplicate cleanup: walk the model folders, bucket by size, stream-hash
 *    only same-size candidates (a full-tree hash of 50GB checkpoints would take
 *    hours; size bucketing prunes ~everything in one readdir pass), then report
 *    groups. Deletion goes through shell.trashItem at the IPC layer.
 *  - Model metadata: name search against Civitai / HuggingFace / ModelScope,
 *    normalised to one candidate shape, and a sidecar JSON written next to the
 *    model file (trigger words, versions, preview URL, source page).
 *
 * All response parsing is pure (tested with captured fixtures); the network
 * layer is netFetch, so the proxy + SSRF posture apply unchanged.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { netFetch } = require('./net-fetch.cjs');

const MODEL_EXT = /\.(safetensors|ckpt|pth|pt|bin|gguf|onnx)$/i;
const MAX_DEPTH = 3;
const SIDECAR_SUFFIX = '.wosai.json';

/** 'mymodel_v1.0.safetensors' → 'mymodel v1.0' (search-friendly display name). */
function displayName(file) {
    return path
        .basename(String(file), path.extname(String(file)))
        .replace(/[_\-]+/g, ' ')
        .trim();
}

function sidecarPath(modelFile) {
    return String(modelFile) + SIDECAR_SUFFIX;
}

/**
 * Walk model dirs (bounded depth) → [{path,size}].
 * Fully async (fs.promises): a library with tens of thousands of files must
 * not block the main process — the old sync readdir/stat walk froze the whole
 * window (IPC, tray, render-guard heartbeats) for the duration of the scan.
 */
async function collectModelFiles(dirs) {
    const out = [];
    const seen = new Set();
    const walk = async (dir, depth) => {
        let entries;
        try {
            entries = await fs.promises.readdir(dir, { withFileTypes: true });
        } catch (_e) {
            return;
        }
        for (const entry of entries) {
            if (entry.name.startsWith('.')) continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                // skip the classic non-model folders
                if (['onnx', 'clip', 'vae_approx'].includes(entry.name.toLowerCase()) && depth === 0)
                    continue;
                if (depth < MAX_DEPTH) await walk(full, depth + 1);
            } else if (MODEL_EXT.test(entry.name)) {
                try {
                    const real = await fs.promises.realpath(full);
                    if (seen.has(real)) continue;
                    seen.add(real);
                    const stat = await fs.promises.stat(full);
                    if (stat.isFile()) out.push({ path: full, size: stat.size });
                } catch (_e) {
                    /* vanished */
                }
            }
        }
    };
    for (const dir of dirs) if (dir) await walk(String(dir), 0);
    return out;
}

/** size bucket → only buckets with >1 member need hashing. */
function bucketBySize(files) {
    const bySize = new Map();
    for (const f of files) {
        const list = bySize.get(f.size) || [];
        list.push(f);
        bySize.set(f.size, list);
    }
    return [...bySize.values()].filter((list) => list.length > 1);
}

/** Stream-sha256 without loading whole checkpoints into memory. */
function hashFile(file, { cancelRef = null, chunkSize = 4 * 1024 * 1024 } = {}) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(file, { highWaterMark: chunkSize });
        stream.on('data', (buf) => {
            if (cancelRef && cancelRef.cancelled) {
                stream.destroy();
                reject(Object.assign(new Error('已取消'), { code: 'CANCELLED' }));
                return;
            }
            hash.update(buf);
        });
        stream.on('error', reject);
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

/**
 * Full duplicate scan: returns groups of byte-identical files (≥2), largest
 * first. onProgress({done,total}) per hashed file.
 */
async function findDuplicates(dirs, { onProgress = () => {}, cancelRef = null } = {}) {
    const files = await collectModelFiles(dirs);
    const buckets = bucketBySize(files);
    const total = buckets.reduce((sum, b) => sum + b.length, 0);
    let done = 0;
    const groups = [];
    for (const bucket of buckets) {
        const byHash = new Map();
        for (const f of bucket) {
            if (cancelRef && cancelRef.cancelled)
                throw Object.assign(new Error('已取消'), { code: 'CANCELLED' });
            try {
                const hash = await hashFile(f.path, { cancelRef });
                const list = byHash.get(hash) || [];
                list.push(f);
                byHash.set(hash, list);
            } catch (error) {
                if (error.code === 'CANCELLED') throw error; // stop the whole scan
                // unreadable file: skip it, the scan is best-effort
            }
            onProgress({ done: ++done, total });
        }
        for (const [hash, list] of byHash)
            if (list.length > 1) groups.push({ hash, size: list[0].size, files: list.map((f) => f.path) });
    }
    groups.sort((a, b) => b.size * b.files.length - a.size * a.files.length);
    return { scanned: files.length, hashed: total, groups };
}

// ── metadata sources ──────────────────────────────────────────────────────────

/** Civitai models search → candidate list (details fetched lazily by fetchVersion). */
function parseCivitaiSearch(json) {
    const items = (Array.isArray(json && json.items) ? json.items : [])
        .filter((m) => m && typeof m === 'object')
        .slice(0, 8);
    return items
        .map((m) => ({
            source: 'civitai',
            id: String(m.id ?? ''),
            name: m.name || '',
            type: m.type || '',
            pageUrl: m.id ? `https://civitai.com/models/${m.id}` : '',
            nsfw: Boolean(m.nsfw),
            creator: (m.creator && m.creator.username) || ''
        }))
        .filter((c) => c.id);
}

/** Civitai model detail → trigger words + versions + preview. */
function parseCivitaiDetail(json) {
    const versions = Array.isArray(json && json.modelVersions) ? json.modelVersions : [];
    return versions.map((v) => ({
        name: v.name || v.id || '',
        trainedWords: Array.isArray(v.trainedWords) ? v.trainedWords : [],
        files: (v.files || []).map((f) => ({
            name: f.name || '',
            size: Number(f.sizeKB) ? Math.round(f.sizeKB * 1024) : 0,
            sha256: (f.hashes && f.hashes.SHA256) || '',
            type: f.type || ''
        })),
        preview: (v.images && v.images[0] && v.images[0].url) || ''
    }));
}

function parseHfSearch(json) {
    const items = Array.isArray(json) ? json.slice(0, 8) : [];
    return items
        .map((m) => ({
            source: 'huggingface',
            id: String(m.id || m.modelId || ''),
            name:
                String(m.id || '')
                    .split('/')
                    .pop() || '',
            type: m.pipeline_tag || '',
            pageUrl: m.id ? `https://huggingface.co/${m.id}` : '',
            nsfw: false,
            downloads: Number(m.downloads) || 0,
            creator: ''
        }))
        .filter((c) => c.id);
}

function parseModelScopeSearch(json) {
    const data = (json && json.data) || json || {};
    const items = Array.isArray(data.Model || data.models || data.Items)
        ? (data.Model || data.models || data.Items).slice(0, 8)
        : [];
    return items
        .map((m) => {
            const id = String(m.Name || m.name || m.ModelId || m.model_id || '');
            const ns = String(m.Namespace || m.namespace || '');
            const full = ns && id && !id.includes('/') ? `${ns}/${id}` : id;
            return {
                source: 'modelscope',
                id: full,
                name: id.split('/').pop() || '',
                type: m.ModelType || m.model_type || '',
                pageUrl: full ? `https://modelscope.cn/models/${full}` : '',
                nsfw: false,
                creator: ''
            };
        })
        .filter((c) => c.id);
}

async function getJson(url, timeoutMs = 12000) {
    const res = await netFetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'WOSAI-Launcher' },
        signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    return res.json();
}

/** Query all three sources; each failure degrades to [] with a note. */
async function searchMeta(name) {
    const q = String(name || '').trim();
    if (!q) return { ok: false, message: '模型名不能为空', results: {}, errors: {} };
    const errors = {};
    const results = {};
    const jobs = [
        [
            'civitai',
            async () =>
                parseCivitaiSearch(
                    await getJson(`https://civitai.com/api/v1/models?search=${encodeURIComponent(q)}&limit=8`)
                )
        ],
        [
            'huggingface',
            async () =>
                parseHfSearch(
                    await getJson(`https://huggingface.co/api/models?search=${encodeURIComponent(q)}&limit=8`)
                )
        ],
        [
            'modelscope',
            async () =>
                parseModelScopeSearch(
                    await getJson(
                        `https://modelscope.cn/api/v1/models?Name=${encodeURIComponent(q)}&PageSize=8`
                    )
                )
        ]
    ];
    await Promise.all(
        jobs.map(async ([source, fn]) => {
            try {
                results[source] = await fn();
            } catch (error) {
                results[source] = [];
                errors[source] = error.message || String(error);
            }
        })
    );
    return { ok: true, results, errors };
}

/** Civitai version details (trainedWords/files/preview) for one model id. */
async function civitaiDetail(modelId) {
    const json = await getJson(`https://civitai.com/api/v1/models/${encodeURIComponent(modelId)}`);
    return parseCivitaiDetail(json);
}

/** Write the sidecar next to the model file. */
function saveSidecar(modelFile, meta) {
    const dest = sidecarPath(modelFile);
    fs.writeFileSync(
        dest,
        JSON.stringify(
            { kind: 'wosai-modelmeta', version: 1, savedAt: new Date().toISOString(), meta },
            null,
            2
        ),
        'utf8'
    );
    return dest;
}

module.exports = {
    MODEL_EXT,
    SIDECAR_SUFFIX,
    displayName,
    sidecarPath,
    collectModelFiles,
    bucketBySize,
    hashFile,
    findDuplicates,
    parseCivitaiSearch,
    parseCivitaiDetail,
    parseHfSearch,
    parseModelScopeSearch,
    searchMeta,
    civitaiDetail,
    saveSidecar
};

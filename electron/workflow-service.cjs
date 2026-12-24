'use strict';

/**
 * Workflow library (Astral-style workflow_* commands): the user's ComfyUI
 * workflows live under  <install>/ComfyUI/user/default/workflows  where
 * subfolders ARE the categories. Everything path-facing goes through
 * resolveInside first — a name like '..\\..\\x' must never escape the root.
 *
 * The pure helpers (resolveInside, parseGraph, graphToApi) are unit-tested
 * with captured fixtures; the IO layer keeps to plain fs calls, and deletion
 * goes through shell.trashItem at the IPC layer (never a hard rm of user work).
 */

const fs = require('fs');
const path = require('path');

const WORKFLOW_SUBDIR = path.join('ComfyUI', 'user', 'default', 'workflows');
const MAX_DEPTH = 4;

function workflowsRoot(comfyDir) {
    return path.join(String(comfyDir || ''), WORKFLOW_SUBDIR);
}

/**
 * Resolve name (or relative sub path) inside root, refusing traversal.
 * Returns the absolute path or null.
 */
function resolveInside(root, name) {
    const target = path.resolve(root, String(name || ''));
    const normalizedRoot = path.resolve(root);
    if (target !== normalizedRoot && !target.startsWith(normalizedRoot + path.sep)) return null;
    return target;
}

/**
 * Recognise the two JSON shapes ComfyUI files carry:
 *  - graph:  { nodes: [{id,type,inputs,outputs,widgets_values}], links: [[id,fromNode,fromSlot,toNode,toSlot,type]] }
 *  - api:    { "3": { class_type, inputs: { field: value | [nodeId, slot] } } }
 */
function parseGraph(json) {
    if (Array.isArray(json && json.nodes)) {
        return { format: 'graph', classTypes: json.nodes.map((n) => String(n.type || '')).filter(Boolean) };
    }
    if (
        json &&
        typeof json === 'object' &&
        Object.keys(json).length > 0 &&
        Object.values(json).every((v) => v && typeof v === 'object' && v.class_type)
    ) {
        return {
            format: 'api',
            classTypes: Object.values(json)
                .map((n) => String(n.class_type || ''))
                .filter(Boolean)
        };
    }
    return { format: 'unknown', classTypes: [] };
}

/**
 * graph → api format. Link inputs resolve through the links table; widget
 * values pair with the node's NON-link inputs (the names the frontend saved
 * alongside them). When the counts disagree, object_info ordering is used if
 * the caller supplied it (live ComfyUI), else positional widget_N names —
 * an honest approximation, counted in `loose`.
 */
function graphToApi(json, objectInfo = null) {
    if (!Array.isArray(json && json.nodes))
        throw Object.assign(new Error('不是图格式工作流'), { code: 'NOT_GRAPH' });
    const linkById = new Map();
    for (const link of json.links || []) {
        if (Array.isArray(link) && link.length >= 5) linkById.set(link[0], link);
    }
    let loose = 0;
    const out = {};
    for (const node of json.nodes) {
        const id = String(node.id);
        const entry = {
            class_type: String(node.type || ''),
            inputs: {},
            _meta: { title: node.title || node.type || id }
        };
        const linked = (node.inputs || []).filter((i) => i && i.link != null && linkById.has(i.link));
        for (const input of linked) {
            const [, fromNode, fromSlot] = linkById.get(input.link);
            entry.inputs[String(input.name)] = [String(fromNode), Number(fromSlot) || 0];
        }
        const values = Array.isArray(node.widgets_values) ? node.widgets_values : [];
        let names = (node.inputs || []).filter((i) => i && i.link == null).map((i) => String(i.name));
        if (names.length !== values.length && objectInfo && objectInfo[node.type]) {
            const def = objectInfo[node.type].input || {};
            const ordered = Object.keys(Object.assign({}, def.required || {}, def.optional || {}));
            const linkedNames = new Set(linked.map((i) => String(i.name)));
            names = ordered.filter((n) => !linkedNames.has(n));
        }
        if (names.length !== values.length) loose += 1;
        values.forEach((value, index) => {
            const name = names[index] != null ? names[index] : `widget_${index + 1}`;
            entry.inputs[String(name)] = value;
        });
        out[id] = entry;
    }
    return { api: out, loose };
}

// ── IO ────────────────────────────────────────────────────────────────────────

function walkWorkflows(root, dir, depth, items) {
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_e) {
        return;
    }
    for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'nodebackup') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (depth < MAX_DEPTH) walkWorkflows(root, full, depth + 1, items);
        } else if (/\.(json|png)$/i.test(entry.name)) {
            let stat = null;
            try {
                stat = fs.statSync(full);
            } catch (_e) {
                /* vanished mid-scan */
            }
            items.push({
                name: path.basename(entry.name, path.extname(entry.name)),
                file: path.relative(root, full).split(path.sep).join('/'),
                category: path.relative(root, dir).split(path.sep).filter(Boolean).join('/'),
                kind: entry.name.toLowerCase().endsWith('.png') ? 'png' : 'json',
                size: stat ? stat.size : 0,
                mtime: stat ? stat.mtimeMs : 0
            });
        }
    }
}

/** List workflows (.json + .png) and the category folders. */
function list(comfyDir) {
    const root = workflowsRoot(comfyDir);
    if (!fs.existsSync(root)) return { ok: true, root, items: [], categories: [] };
    const items = [];
    walkWorkflows(root, root, 0, items);
    items.sort((a, b) => b.mtime - a.mtime);
    const categories = new Set();
    for (const item of items)
        if (item.category) {
            const parts = item.category.split('/');
            for (let i = 1; i <= parts.length; i += 1) categories.add(parts.slice(0, i).join('/'));
        }
    return { ok: true, root, items, categories: [...categories].sort() };
}

/** Read + parse one workflow (graph or api). */
function read(comfyDir, file) {
    const root = workflowsRoot(comfyDir);
    const target = resolveInside(root, file);
    if (!target) throw Object.assign(new Error('工作流路径非法'), { code: 'PATH_ESCAPE' });
    if (!/\.json$/i.test(target))
        throw Object.assign(new Error('仅 JSON 工作流可解析'), { code: 'NOT_JSON' });
    const json = JSON.parse(fs.readFileSync(target, 'utf8'));
    return { json, parsed: parseGraph(json) };
}

/** Write the api-format twin — into destDir when given, else next to the source. */
function exportApi(comfyDir, file, objectInfo, destDir = '') {
    const root = workflowsRoot(comfyDir);
    const target = resolveInside(root, file);
    if (!target || !fs.existsSync(target))
        throw Object.assign(new Error('工作流不存在'), { code: 'NOT_FOUND' });
    const { json, parsed } = read(comfyDir, file);
    const apiDoc = parsed.format === 'api' ? { api: json, loose: 0 } : graphToApi(json, objectInfo);
    const baseName = `${path.basename(target).replace(/\.json$/i, '')}.api.json`;
    const dest =
        destDir && path.isAbsolute(String(destDir))
            ? path.join(String(destDir), baseName)
            : target.replace(/\.json$/i, '') + '.api.json';
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, JSON.stringify(apiDoc.api, null, 2), 'utf8');
    return { path: dest, loose: apiDoc.loose };
}

/** class_types used by a workflow (for the missing-plugin scan). */
function classTypes(comfyDir, file) {
    return read(comfyDir, file).parsed.classTypes;
}

/** Create a category folder (guarded). */
function createCategory(comfyDir, category) {
    const root = workflowsRoot(comfyDir);
    const target = resolveInside(root, category);
    if (!target || target === path.resolve(root))
        throw Object.assign(new Error('分类名称非法'), { code: 'PATH_ESCAPE' });
    if (String(category).length > 64 || /[\\:*?"<>|]/.test(category))
        throw Object.assign(new Error('分类名称不能超过 64 字符或含非法字符'), { code: 'BAD_NAME' });
    fs.mkdirSync(target, { recursive: true });
    return target;
}

function rename(comfyDir, file, newName) {
    const root = workflowsRoot(comfyDir);
    const from = resolveInside(root, file);
    if (!from || !fs.existsSync(from)) throw Object.assign(new Error('工作流不存在'), { code: 'NOT_FOUND' });
    const clean = String(newName || '')
        .trim()
        .replace(/[\\/:*?"<>|]/g, '');
    if (!clean) throw Object.assign(new Error('名称不能为空'), { code: 'BAD_NAME' });
    const to = path.join(path.dirname(from), clean + path.extname(from));
    if (fs.existsSync(to)) throw Object.assign(new Error('同名工作流已存在'), { code: 'EXISTS' });
    fs.renameSync(from, to);
    return path.basename(to);
}

/** Resolve for deletion — the IPC layer trashes, this never hard-deletes. */
function resolveForDelete(comfyDir, file) {
    const root = workflowsRoot(comfyDir);
    const target = resolveInside(root, file);
    if (!target || !fs.existsSync(target))
        throw Object.assign(new Error('工作流不存在'), { code: 'NOT_FOUND' });
    return target;
}

/** Import: copy a picked file into root (or a category), dedup the name. */
function importFile(comfyDir, sourcePath, category) {
    const root = workflowsRoot(comfyDir);
    const destDir = category ? resolveInside(root, category) : root;
    if (!destDir) throw Object.assign(new Error('分类路径非法'), { code: 'PATH_ESCAPE' });
    if (!/\.(json|png)$/i.test(sourcePath))
        throw Object.assign(new Error('仅支持 .json / .png 工作流'), { code: 'BAD_KIND' });
    fs.mkdirSync(destDir, { recursive: true });
    const base = path.basename(sourcePath);
    let dest = path.join(destDir, base);
    let n = 1;
    while (fs.existsSync(dest)) {
        const ext = path.extname(base);
        dest = path.join(destDir, `${path.basename(base, ext)} (${n++})${ext}`);
    }
    fs.copyFileSync(sourcePath, dest);
    return path.basename(dest);
}

module.exports = {
    WORKFLOW_SUBDIR,
    workflowsRoot,
    resolveInside,
    parseGraph,
    graphToApi,
    list,
    read,
    exportApi,
    classTypes,
    createCategory,
    rename,
    resolveForDelete,
    importFile
};

'use strict';

/**
 * 整合包更新 manifest（declarative package update）。
 *
 * 参考 ComfyUI-Mie-Package-Launcher 的 `core/package_manifest.py` + 更新服务的
 * diff/report 契约，移植成 Electron 侧的纯函数模块：**不依赖** electron / 网络 /
 * 子进程，因此可以直接被单测覆盖，`ipc/package.cjs` 只做取数与执行编排。
 *
 * 一张 manifest 由 UP 主（内容作者）手写，描述"这次整合包更新要做的事"：
 * 升内核 / 装或卸插件 / 声明依赖 / 记录模型。本模块负责：
 *   - parseManifest：结构 + 枚举 + 必填字段校验（不合法即抛 ManifestError）
 *   - canonicalSha256 / verifyIntegrity：sha256 规范化校验（去 sha256 字段后排序紧凑序列化）
 *   - diffManifest：把每项与"当前环境快照"对比，产出 satisfied / to_apply / manual_required
 *     / not_applicable 状态 + machine 可读的 reason 枚举
 *   - FROZEN_PKGS：torch 系 + numpy 永不自动升（ABI/CUDA 保护）→ manual_required
 *   - matchesPackageTarget：package_target.channel 与当前环境名的词边界匹配
 */

const crypto = require('node:crypto');

const SUPPORTED_MANIFEST_VERSION = 1;
const VALID_KINDS = ['core', 'plugin', 'model', 'dependency'];
const VALID_CORE_MODES = ['exact', 'min', 'channel', 'commit'];
const VALID_PLUGIN_ACTIONS = ['install', 'uninstall', 'enable', 'disable', 'update'];
const VALID_CHANNELS = ['stable', 'master'];
const VALID_PLUGIN_KINDS = ['git', 'cnr', 'local'];

// 这些包的版本直接决定 CUDA/ABI 兼容，升级必须人工确认，绝不自动执行。
const FROZEN_PKGS = ['torch', 'torchvision', 'torchaudio', 'torchtune', 'triton', 'xformers', 'numpy'];

class ManifestError extends Error {
    constructor(message) {
        super(message);
        this.code = 'INVALID_MANIFEST';
    }
}

function assertValid(cond, message) {
    if (!cond) throw new ManifestError(message);
}

/** 版本字符串 -> 可比较元组；空/nightly/None -> [-1]（小于任何正式版）。 */
function parseVersion(v) {
    if (v == null || v === '') return [-1];
    let s = String(v).trim();
    if (/^v/i.test(s)) s = s.slice(1);
    if (s.includes('-')) s = s.replace(/-.*$/, '');
    const parts = s.split('.').map((seg) => {
        const n = parseInt(seg, 10);
        return Number.isNaN(n) ? 0 : n;
    });
    return parts.length ? parts : [-1];
}

function compareVersions(a, b) {
    const pa = parseVersion(a);
    const pb = parseVersion(b);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i += 1) {
        const x = pa[i] || 0;
        const y = pb[i] || 0;
        if (x > y) return 1;
        if (x < y) return -1;
    }
    return 0;
}

// ── canonical JSON + sha256 ────────────────────────────────────────────────
// 规则须与 UP 主生成命令一致：key 字典序、无多余空白、UTF-8 不转义中文。
function canonicalJson(obj) {
    if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
    if (Array.isArray(obj)) return `[${obj.map(canonicalJson).join(',')}]`;
    const keys = Object.keys(obj).sort();
    const body = keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',');
    return `{${body}}`;
}

function canonicalSha256(manifest) {
    const copy = { ...manifest };
    delete copy.sha256;
    return crypto.createHash('sha256').update(canonicalJson(copy), 'utf8').digest('hex');
}

/** 返回 { ok, actual }：未声明 sha256 视为通过（仅告警，不阻断）。 */
function verifyIntegrity(manifest) {
    const declared = manifest.sha256;
    if (!declared) return { ok: true, actual: null, skipped: true };
    const actual = canonicalSha256(manifest);
    return {
        ok: String(declared).trim().toLowerCase() === actual,
        actual,
        declared: String(declared).trim()
    };
}

// ── 词边界匹配（避免 v9 命中 V19）──────────────────────────────────────────
function tokenize(value) {
    return String(value || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
}
function tokenMatch(haystack, needle) {
    const hay = new Set(tokenize(haystack));
    return tokenize(needle).some((token) => hay.has(token));
}
function matchesPackageTarget(packageTarget, activeEnvName) {
    if (!packageTarget) return { ok: true, reason: 'no_target' };
    const channel = packageTarget.channel;
    if (!channel) return { ok: true, reason: 'no_channel' };
    return tokenMatch(activeEnvName, channel)
        ? { ok: true, reason: 'matched' }
        : {
              ok: false,
              reason: 'channel_mismatch',
              detail: `需要 channel "${channel}"，当前环境 "${activeEnvName || '(默认)'}"`
          };
}

function normalizePackageName(name) {
    return String(name || '')
        .trim()
        .toLowerCase()
        .replace(/[-_.]+/g, '-');
}
function isFrozen(spec) {
    const base = normalizePackageName(String(spec).split(/[=<>!~\[\s@]/)[0]);
    return FROZEN_PKGS.includes(base);
}

// ── 解析 + 校验 ────────────────────────────────────────────────────────────
function parseManifest(manifest) {
    assertValid(
        manifest && typeof manifest === 'object' && !Array.isArray(manifest),
        'manifest 顶层必须是 JSON 对象'
    );
    assertValid('manifest_version' in manifest, '缺必填字段: manifest_version');
    const mv = manifest.manifest_version;
    assertValid(
        typeof mv === 'number' && Number.isInteger(mv) && mv >= 1,
        `manifest_version 必须是 >=1 的整数，得到 ${mv}`
    );
    assertValid(
        mv <= SUPPORTED_MANIFEST_VERSION,
        `manifest_version=${mv} 超出本启动器支持的最高版本 ${SUPPORTED_MANIFEST_VERSION}，请升级启动器`
    );
    assertValid(typeof manifest.id === 'string' && manifest.id, '缺必填字段: id (非空字符串)');
    assertValid(typeof manifest.name === 'string' && manifest.name, '缺必填字段: name (字符串)');

    const items = manifest.items;
    assertValid(Array.isArray(items) && items.length > 0, 'items 必须是非空数组');

    const seen = new Set();
    const parsed = items.map((item, idx) => {
        assertValid(item && typeof item === 'object' && !Array.isArray(item), `items[${idx}] 必须是对象`);
        assertValid(typeof item.id === 'string' && item.id, `items[${idx}] 缺 id (非空字符串)`);
        assertValid(!seen.has(item.id), `items[${idx}] id 重复: ${item.id}`);
        seen.add(item.id);
        assertValid(
            VALID_KINDS.includes(item.kind),
            `items[${idx}] (${item.id}) kind=${item.kind} 非法，允许: ${VALID_KINDS.join(', ')}`
        );
        assertValid(
            typeof item.title === 'string' && item.title,
            `items[${idx}] (${item.id}) 缺 title (非空字符串)`
        );
        validateItemByKind(item, idx, item.kind);
        return item;
    });

    return { manifest_version: mv, id: manifest.id, name: manifest.name, items: parsed, raw: manifest };
}

function validateItemByKind(item, idx, kind) {
    const where = `items[${idx}] (${item.id})`;
    if (kind === 'core') {
        const sel = item.selection;
        assertValid(sel && typeof sel === 'object', `${where} core 缺 selection 对象`);
        assertValid(
            VALID_CORE_MODES.includes(sel.mode),
            `${where} selection.mode=${sel.mode} 非法，允许: ${VALID_CORE_MODES.join(', ')}`
        );
        assertValid(typeof sel.ref === 'string' && sel.ref, `${where} selection.ref 必须是非空字符串`);
        if (sel.mode === 'channel')
            assertValid(
                VALID_CHANNELS.includes(sel.ref),
                `${where} mode=channel 时 ref=${sel.ref} 非法，允许: ${VALID_CHANNELS.join(', ')}`
            );
        if (sel.mode === 'commit')
            assertValid(
                /^[0-9a-f]{7,40}$/i.test(sel.ref),
                `${where} mode=commit 时 ref 需为 7-40 位十六进制`
            );
    } else if (kind === 'plugin') {
        assertValid(
            VALID_PLUGIN_ACTIONS.includes(item.action),
            `${where} action=${item.action} 非法，允许: ${VALID_PLUGIN_ACTIONS.join(', ')}`
        );
        if (item.plugin_kind && !VALID_PLUGIN_KINDS.includes(item.plugin_kind))
            assertValid(false, `${where} plugin_kind=${item.plugin_kind} 非法`);
        if (item.action !== 'update')
            assertValid(
                typeof item.spec === 'string' && item.spec,
                `${where} action=${item.action} 需要 spec (非空字符串)`
            );
        if (item.action === 'install')
            assertValid(isSafeRepoUrl(item.url || item.spec), `${where} install 需要合法的 https 仓库地址`);
    } else if (kind === 'model') {
        const dest = item.dest;
        assertValid(dest && typeof dest === 'object', `${where} model 缺 dest 对象`);
        assertValid(
            isSafeRelativePath(dest.filename),
            `${where} dest.filename 非法（禁止绝对路径 / 目录穿越）`
        );
        assertValid(isSafeCategory(dest.category), `${where} dest.category 非法`);
        if (item.links != null) {
            assertValid(Array.isArray(item.links), `${where} links 必须是数组`);
            item.links.forEach((link, li) => {
                assertValid(link && typeof link === 'object', `${where} links[${li}] 必须是对象`);
                assertValid(isHttpsUrl(link.url), `${where} links[${li}].url 必须是 https 地址`);
            });
        }
        if (item.sha256)
            assertValid(/^[0-9a-f]{64}$/i.test(item.sha256), `${where} sha256 需为 64 位十六进制`);
    } else if (kind === 'dependency') {
        const pkgs = item.packages;
        assertValid(Array.isArray(pkgs) && pkgs.length > 0, `${where} dependency 缺 packages (非空数组)`);
        pkgs.forEach((pkg, pi) => {
            assertValid(pkg && typeof pkg === 'object', `${where} packages[${pi}] 必须是对象`);
            assertValid(typeof pkg.spec === 'string' && pkg.spec, `${where} packages[${pi}].spec 必填`);
            // Only allow a pip requirement spec; reject anything a shell could act on.
            assertValid(
                /^[\w.][\w.\-]*(\[[\w,\-.]+\])?\s*((===?|~=|<=|>=|<|>|\^|!=)\s*[\w.*+\-]+(\s*,\s*((===?|~=|<=|>=|<|>|\^|!=)\s*[\w.*+\-]+))*)?$/i.test(
                    pkg.spec.trim()
                ),
                `${where} packages[${pi}].spec 含非法字符: ${pkg.spec}`
            );
        });
    }
}

// 安全边界：模型文件名不得是绝对路径或含 ..；URL 只允许 https（防下载任意可执行文件）。
function isSafeRelativePath(value) {
    if (typeof value !== 'string' || !value) return false;
    if (/^[a-zA-Z]:[\\/]/.test(value) || value.startsWith('/') || value.startsWith('\\')) return false;
    return !/(^|[\\/])\.\.([\\/]|$)/.test(value);
}
const CATEGORIES = [
    'checkpoints',
    'loras',
    'vae',
    'vae_approx',
    'controlnet',
    'clip',
    'clip_vision',
    'upscale_models',
    'gligen',
    'hypernetworks',
    'embeddings',
    'diffusers',
    'unet',
    'ipadapter',
    'photomaker',
    'style_models',
    'onnx',
    'classifiers',
    'model_patches',
    'audio_encoders',
    'configs'
];
function isSafeCategory(value) {
    if (value == null || value === '') return true;
    return CATEGORIES.includes(String(value).toLowerCase());
}
function isHttpsUrl(value) {
    return typeof value === 'string' && /^https:\/\/[^\s]+$/i.test(value);
}
function isSafeRepoUrl(value) {
    return isHttpsUrl(value) || /^git@github\.com:[\w./-]+$/i.test(String(value || ''));
}

// ── 环境快照（由调用方采集后传入，保持本模块纯净）─────────────────────────
// snapshot = {
//   envName, packageTarget,
//   core: { currentRef, currentVersion },
//   plugins: [{ dirName, url, hash, enabled }],
//   packages: [{ name, version }],
// }

function findPlugin(snapshot, spec) {
    const dir = String(spec || '').trim();
    return (
        (snapshot.plugins || []).find(
            (p) => p.dirName === dir || (p.url && normalizeRepo(p.url) === normalizeRepo(spec))
        ) || null
    );
}
function normalizeRepo(url) {
    return String(url || '')
        .trim()
        .replace(/\.git$/i, '')
        .replace(/\/+$/, '')
        .toLowerCase();
}
function findPackage(snapshot, spec) {
    const base = normalizePackageName(String(spec).split(/[=<>!~\[\s@]/)[0]);
    return (snapshot.packages || []).find((p) => normalizePackageName(p.name) === base) || null;
}

// diff 结果状态枚举 + reason 枚举（machine 可读，供 UI 上色与 CLI exit code）。
const STATUS = {
    satisfied: 'satisfied',
    toApply: 'to_apply',
    manualRequired: 'manual_required',
    notApplicable: 'not_applicable'
};

function diffManifest(parsed, snapshot) {
    const results = parsed.items.map((item) => diffItem(item, snapshot));
    return {
        manifest: { id: parsed.id, name: parsed.name, version: parsed.manifest_version },
        results,
        summary: {
            satisfied: results.filter((r) => r.status === STATUS.satisfied).length,
            toApply: results.filter((r) => r.status === STATUS.toApply).length,
            manualRequired: results.filter((r) => r.status === STATUS.manualRequired).length,
            notApplicable: results.filter((r) => r.status === STATUS.notApplicable).length
        }
    };
}

function diffItem(item, snapshot) {
    const base = { id: item.id, kind: item.kind, title: item.title };

    // package_target 前置门：不匹配当前环境 → not_applicable（整体跳过，附原因）。
    const target = matchesPackageTarget(item.package_target || snapshot.packageTarget, snapshot.envName);
    if (!target.ok)
        return { ...base, status: STATUS.notApplicable, reason: 'channel_mismatch', detail: target.detail };

    if (item.kind === 'core') return diffCore(item, snapshot, base);
    if (item.kind === 'plugin') return diffPlugin(item, snapshot, base);
    if (item.kind === 'dependency') return diffDependency(item, snapshot, base);
    // model：启动器无法在此确认模型是否已存在（需大目录扫描），统一交人工/其它流程。
    return {
        ...base,
        status: STATUS.manualRequired,
        reason: 'model_manual',
        detail: '模型请通过「模型库」或整合包渠道处理'
    };
}

function diffCore(item, snapshot, base) {
    const sel = item.selection || {};
    const current = snapshot.core || {};
    const desired = sel.ref;
    if (sel.mode === 'commit') {
        const match =
            (current.currentRef || '').toLowerCase().startsWith(desired.toLowerCase()) ||
            (current.currentRef || '').toLowerCase() === desired.toLowerCase();
        return match
            ? { ...base, status: STATUS.satisfied, reason: 'commit_matches', detail: desired }
            : {
                  ...base,
                  status: STATUS.toApply,
                  reason: 'commit_differs',
                  desired,
                  current: current.currentRef || ''
              };
    }
    if (sel.mode === 'channel') {
        // 频道目标（stable/master）无法离线判定，标记需通过版本页切换。
        return {
            ...base,
            status: STATUS.manualRequired,
            reason: 'core_channel',
            detail: `请在「版本」页切换到 ${desired}`
        };
    }
    const cmp = compareVersions(current.currentVersion, desired);
    if (sel.mode === 'exact') {
        return cmp === 0
            ? { ...base, status: STATUS.satisfied, reason: 'version_matches', detail: desired }
            : {
                  ...base,
                  status: STATUS.manualRequired,
                  reason: 'core_exact',
                  detail: `目标 ${desired}，当前 ${current.currentVersion || '未知'}，请在「版本」页切换`
              };
    }
    // min: current >= desired 视为满足
    return cmp >= 0
        ? {
              ...base,
              status: STATUS.satisfied,
              reason: 'version_min_ok',
              detail: `${current.currentVersion} >= ${desired}`
          }
        : {
              ...base,
              status: STATUS.manualRequired,
              reason: 'core_min_upgrade',
              detail: `需升级到至少 ${desired}`
          };
}

function diffPlugin(item, snapshot, base) {
    const existing = findPlugin(snapshot, item.spec || item.url);
    const action = item.action;
    if (action === 'install') {
        if (existing)
            return {
                ...base,
                status: STATUS.satisfied,
                reason: 'already_installed',
                detail: existing.dirName
            };
        return { ...base, status: STATUS.toApply, reason: 'needs_install' };
    }
    if (action === 'uninstall') {
        if (!existing) return { ...base, status: STATUS.satisfied, reason: 'not_present' };
        return { ...base, status: STATUS.toApply, reason: 'needs_uninstall', detail: existing.dirName };
    }
    if (action === 'enable') {
        if (existing && existing.enabled)
            return { ...base, status: STATUS.satisfied, reason: 'already_enabled' };
        return { ...base, status: STATUS.toApply, reason: 'needs_enable' };
    }
    if (action === 'disable') {
        if (existing && !existing.enabled)
            return { ...base, status: STATUS.satisfied, reason: 'already_disabled' };
        return { ...base, status: STATUS.toApply, reason: 'needs_disable' };
    }
    // update: 已知落后则执行，否则先安装
    if (!existing) return { ...base, status: STATUS.toApply, reason: 'needs_install' };
    return { ...base, status: STATUS.toApply, reason: 'needs_update', detail: existing.dirName };
}

function diffDependency(item, snapshot, base) {
    const frozen = (item.packages || []).some((pkg) => isFrozen(pkg.spec));
    if (frozen)
        return {
            ...base,
            status: STATUS.manualRequired,
            reason: 'frozen_package',
            detail: 'torch/numpy 等关键包需人工升级'
        };
    const missing = (item.packages || []).filter(
        (pkg) => !packageSatisfied(findPackage(snapshot, pkg.spec), pkg.spec)
    );
    if (!missing.length) return { ...base, status: STATUS.satisfied, reason: 'packages_present' };
    return {
        ...base,
        status: STATUS.toApply,
        reason: 'needs_packages',
        packages: missing.map((p) => p.spec)
    };
}

// Loose presence check: a pinned spec (==) needs the exact version, otherwise the
// package merely being installed counts as satisfied (constraint resolution is pip's job).
function packageSatisfied(found, spec) {
    if (!found) return false;
    const exact = spec.match(/==\s*([\w.+-]+)/);
    if (exact) return compareVersions(found.version, exact[1]) === 0;
    return true;
}

module.exports = {
    SUPPORTED_MANIFEST_VERSION,
    VALID_KINDS,
    FROZEN_PKGS,
    STATUS,
    ManifestError,
    parseVersion,
    compareVersions,
    canonicalJson,
    canonicalSha256,
    verifyIntegrity,
    matchesPackageTarget,
    parseManifest,
    diffManifest,
    normalizePackageName,
    isFrozen
};

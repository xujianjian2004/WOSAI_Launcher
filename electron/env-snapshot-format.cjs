'use strict';

/** Pure snapshot format validation, serialization and restore planning. */

const crypto = require('crypto');
const { fail } = require('./shared-util.cjs');

const SNAPSHOT_VERSION = 1;
const SNAPSHOT_DIR_SEGMENTS = ['.wosai', 'snapshots'];
const MAX_SNAPSHOTS = 60;
const MAX_PACKAGES = 5000;

// 40 (sha1) or 64 (sha256) hex — a short hash cannot be pinned across clones.
const COMMIT_RE = /^(?:[a-f\d]{40}|[a-f\d]{64})$/i;
const SOURCE_RE = /^(?:manual|before-update)$/;
const FILE_RE = /^snap-\d{8}-\d{6}-[a-f\d]{4}\.json$/;
// Same discipline as custom-nodes-service.resolveNode plus Windows name rules.
function isValidSnapshotNodeName(name) {
    return (
        typeof name === 'string' &&
        !!name &&
        !/[<>:"/\\|?*]/u.test(name) &&
        ![...name].some((c) => c.charCodeAt(0) < 32) &&
        !/[. ]$/.test(name) &&
        !name.startsWith('.')
    );
}

function isSafeUrl(url) {
    if (typeof url !== 'string' || url.length > 1024) return false;
    if (/[\u0000-\u001F\u007F\s]/.test(url)) return false;
    return url === '' || /^(?:https?:\/\/|git@)/i.test(url);
}

/** Strict parse of a snapshot file body. Throws { code: 'SNAPSHOT_INVALID' }. */
function parseSnapshot(text) {
    let s;
    try {
        s = JSON.parse(text);
    } catch (_error) {
        fail('SNAPSHOT_INVALID', '快照不是合法 JSON');
    }
    if (!s || typeof s !== 'object' || Array.isArray(s)) fail('SNAPSHOT_INVALID', '快照结构非法');
    if (s.version !== SNAPSHOT_VERSION) fail('SNAPSHOT_INVALID', `快照版本不支持：${s.version}`);
    if (typeof s.created !== 'string' || !Number.isFinite(Date.parse(s.created)))
        fail('SNAPSHOT_INVALID', '快照缺少合法创建时间');
    if (s.note !== undefined && (typeof s.note !== 'string' || s.note.length > 200))
        fail('SNAPSHOT_INVALID', '快照备注无效');
    if (!SOURCE_RE.test(String(s.source || ''))) fail('SNAPSHOT_INVALID', '快照来源字段无效');
    const core = s.core;
    if (!core || typeof core !== 'object' || typeof core.branch !== 'string' || core.branch.length > 200)
        fail('SNAPSHOT_INVALID', '快照核心信息无效');
    if (typeof core.commit !== 'string' || (core.commit !== '' && !COMMIT_RE.test(core.commit)))
        fail('SNAPSHOT_INVALID', '快照核心 commit 不是完整哈希');
    if (!Array.isArray(s.nodes) || s.nodes.length > 5000) fail('SNAPSHOT_INVALID', '快照节点列表无效');
    for (const n of s.nodes) {
        if (
            !n ||
            typeof n !== 'object' ||
            !isValidSnapshotNodeName(n.name) ||
            typeof n.enabled !== 'boolean' ||
            !isSafeUrl(n.url) ||
            typeof n.commit !== 'string' ||
            (n.commit !== '' && !COMMIT_RE.test(n.commit))
        )
            fail('SNAPSHOT_INVALID', `快照节点无效：${(n && n.name) || '?'}`);
    }
    if (new Set(s.nodes.map((n) => n.name.toLowerCase())).size !== s.nodes.length)
        fail('SNAPSHOT_INVALID', '快照存在重名节点');
    if (!Array.isArray(s.packages) || s.packages.length > MAX_PACKAGES)
        fail('SNAPSHOT_INVALID', '快照包列表无效');
    for (const line of s.packages) {
        if (
            typeof line !== 'string' ||
            !line.trim() ||
            line.length > 1024 ||
            /[\r\n\0\u0001-\u001F\u007F]/.test(line) ||
            (line.startsWith('-') && !line.startsWith('-e '))
        )
            fail('SNAPSHOT_INVALID', '快照包含不可回放的 pip 行');
    }
    return {
        version: SNAPSHOT_VERSION,
        created: s.created,
        note: typeof s.note === 'string' ? s.note : '',
        source: s.source,
        core: { commit: core.commit, branch: core.branch },
        nodes: s.nodes.map((n) => ({
            name: n.name,
            enabled: n.enabled,
            url: n.url,
            commit: n.commit
        })),
        packages: s.packages.map((line) => line.trim())
    };
}

/** Deterministic serialization: nodes by name, packages sorted, trailing NL. */
function serializeSnapshot(s) {
    return (
        JSON.stringify(
            {
                version: SNAPSHOT_VERSION,
                created: s.created,
                ...(s.note ? { note: s.note } : {}),
                source: s.source,
                core: { commit: s.core.commit, branch: s.core.branch },
                nodes: [...s.nodes].sort((a, b) => a.name.localeCompare(b.name)),
                packages: [...s.packages].sort()
            },
            null,
            2
        ) + '\n'
    );
}

/** snap-YYYYMMDD-HHMMSS-xxxx.json (xxxx keeps same-second captures distinct). */
function snapshotFileName(created, seed) {
    const d = new Date(created);
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const tail = String(seed || crypto.randomBytes(2).toString('hex')).slice(0, 4);
    return `snap-${stamp}-${tail}.json`;
}

/** Validate an untrusted file name before touching the snapshot directory. */
function isSnapshotFileName(name) {
    return typeof name === 'string' && FILE_RE.test(name);
}

/**
 * Trim a snapshot to the fields the list UI needs. The full body can be tens of
 * kilobytes (pip freeze of a 255-package env); returning every stored snapshot
 * verbatim on each list call would push a megabyte through structured clone.
 * Restore reads the real file back by name, so no list consumer needs the arrays.
 */
function summarize(file, s, error) {
    if (!s)
        return {
            file,
            error: error || '快照无效',
            created: '',
            source: '',
            note: '',
            core: { commit: '', branch: '' },
            nodeCount: 0,
            packageCount: 0
        };
    return {
        file,
        error: error || '',
        created: s.created,
        source: s.source,
        note: s.note || '',
        core: s.core,
        nodeCount: s.nodes.length,
        packageCount: s.packages.length
    };
}

/**
 * Pure diff of a snapshot against the CURRENT install, producing the ordered
 * action list restoreSnapshot() replays. currentItems are custom-nodes-service
 * list() entries; coreCurrent is { commit, branch }. Keeping this pure is what
 * makes the rollback logic unit-testable without a git working tree.
 */
function buildRestorePlan(snapshot, current) {
    const plan = {
        coreCheckout: '',
        coreReason: '',
        nodeActions: [],
        missing: [],
        packages: snapshot.packages.length > 0
    };
    const coreCommit = (current.coreCommit || '').trim();
    if (snapshot.core.commit) {
        if (coreCommit === snapshot.core.commit) plan.coreReason = 'already';
        else plan.coreCheckout = snapshot.core.commit;
    } else {
        plan.coreReason = 'not-recorded';
    }
    const byName = new Map(current.nodes.map((n) => [n.name.toLowerCase(), n]));
    for (const node of snapshot.nodes) {
        const live = byName.get(node.name.toLowerCase());
        if (!live) {
            plan.missing.push(node.name);
            continue;
        }
        const actions = [];
        if (node.commit && live.isGit && live.hash && !live.hash.startsWith(node.commit.slice(0, 7)))
            actions.push('checkout');
        else if (node.commit && live.isGit && !live.hash) actions.push('checkout');
        const liveEnabled = live.enabled === true;
        if (node.enabled !== liveEnabled) actions.push(node.enabled ? 'enable' : 'disable');
        if (actions.length)
            plan.nodeActions.push({
                name: node.name,
                dirName: live.dirName,
                actions,
                commit: node.commit,
                url: node.url,
                targetEnabled: node.enabled
            });
    }
    return plan;
}

module.exports = {
    SNAPSHOT_VERSION,
    SNAPSHOT_DIR_SEGMENTS,
    MAX_SNAPSHOTS,
    MAX_PACKAGES,
    COMMIT_RE,
    SOURCE_RE,
    isValidSnapshotNodeName,
    isSafeUrl,
    fail,
    parseSnapshot,
    serializeSnapshot,
    snapshotFileName,
    isSnapshotFileName,
    summarize,
    buildRestorePlan
};

'use strict';

/**
 * Logical environment snapshots (借鉴 Kano 的 environment-snapshots.ts).
 *
 * The file-level backup in backup-service.cjs is the heavy, correct tool for a
 * destroyed venv — but it cannot answer the everyday failure "I updated the
 * custom nodes and now ComfyUI won't boot, take me back ten minutes". A logical
 * snapshot stores WHAT the install is (core commit + each git node's
 * url/commit/enabled flag + the pip freeze list) in a few kilobytes under
 * `<comfyRoot>/.wosai/snapshots/`, and restoring replays exactly that:
 * checkout the recorded commits, flip the `.disabled` suffixes back, reinstall
 * the pinned packages.
 *
 * Layout mirrors the project's service convention: the pure functions
 * (parse / serialize / plan / file naming) carry no IO and are fully unit-tested;
 * the async capture/restore helpers take their dependencies (run, envService,
 * customNodes) explicitly so the same logic serves IPC and the pre-update hook.
 *
 * Trust model: snapshot files live in the user's own install folder and are
 * edited by humans, so parseSnapshot validates like it came from the network —
 * strict node names, full-length commit hashes, no control chars, no option
 * smuggling through pip lines (only `-e ` prefixed entries may start with `-`).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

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

function fail(code, message) {
    throw Object.assign(new Error(message), { code });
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

// ── restore lock ───────────────────────────────────────────────────────────
// Kano refuses to launch an app while its snapshot is mid-restore (assertSnapshotIdle);
// the same gate protects both our start-comfy handler and the extension tasks.
// Keyed by resolved comfyRoot so multi-environment restores never block each other.
const restoring = new Set();

function keyFor(comfyRoot) {
    return String(comfyRoot || '')
        .trim()
        .toLowerCase();
}

function markRestoring(comfyRoot) {
    const key = keyFor(comfyRoot);
    if (!key) fail('NO_COMFY_DIR', '未确定 ComfyUI 目录');
    if (restoring.has(key)) fail('RESTORING', '该环境正在恢复快照，请等待完成');
    restoring.add(key);
    return () => restoring.delete(key);
}

function isRestoring(comfyRoot) {
    return restoring.has(keyFor(comfyRoot));
}

function assertIdle(comfyRoot) {
    if (isRestoring(comfyRoot)) fail('RESTORING', '环境快照正在恢复中，请等待恢复完成后再操作。');
}

// ── directory helpers ──────────────────────────────────────────────────────

function snapshotDir(comfyRoot) {
    return path.join(comfyRoot, ...SNAPSHOT_DIR_SEGMENTS);
}

/** All snapshot files, newest first; corrupt files are reported, never fatal. */
function listSnapshotFiles(comfyRoot) {
    const dir = snapshotDir(comfyRoot);
    let names;
    try {
        names = fs.readdirSync(dir).filter((n) => isSnapshotFileName(n));
    } catch (error) {
        if (error.code === 'ENOENT') return { dir, entries: [] };
        throw error;
    }
    const entries = names.map((file) => {
        try {
            return {
                file,
                snapshot: parseSnapshot(fs.readFileSync(path.join(dir, file), 'utf8')),
                error: ''
            };
        } catch (error) {
            return { file, snapshot: null, error: error.message };
        }
    });
    entries.sort((a, b) => {
        const ca = a.snapshot ? Date.parse(a.snapshot.created) : 0;
        const cb = b.snapshot ? Date.parse(b.snapshot.created) : 0;
        return cb - ca;
    });
    return { dir, entries };
}

function writeSnapshot(comfyRoot, snapshot) {
    const dir = snapshotDir(comfyRoot);
    const existing = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => isSnapshotFileName(n)).length : 0;
    if (existing >= MAX_SNAPSHOTS)
        fail('TOO_MANY', `快照数量已达上限（${MAX_SNAPSHOTS} 个），请先删除旧快照`);
    fs.mkdirSync(dir, { recursive: true });
    const file = snapshotFileName(snapshot.created);
    const target = path.join(dir, file);
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, serializeSnapshot(snapshot), 'utf8');
    fs.renameSync(tmp, target);
    return { file, target };
}

// ── IO: capture / restore ──────────────────────────────────────────────────

/** Full core HEAD + current branch ('' on detached HEAD or non-git core). */
async function readCoreState(run, gitExe, coreDir) {
    if (!gitExe) return { commit: '', branch: '' };
    let commit = '';
    let branch = '';
    try {
        commit = (await run(gitExe, ['-C', coreDir, 'rev-parse', 'HEAD'], { timeoutMs: 15000 })).trim();
        if (!COMMIT_RE.test(commit)) commit = '';
    } catch (_error) {
        return { commit: '', branch: '' };
    }
    try {
        branch = (
            await run(gitExe, ['-C', coreDir, 'branch', '--show-current'], { timeoutMs: 15000 })
        ).trim();
    } catch (_error) {
        branch = '';
    }
    return { commit, branch };
}

/**
 * Build a snapshot object from already-gathered facts (pure-ish; caller lists
 * nodes and freezes packages so progress reporting stays in the IPC layer).
 */
function assembleSnapshot({ core, items, packages, note, source }) {
    const nodes = (items || [])
        .filter((n) => n.isGit && (!n.hash || COMMIT_RE.test(n.hash) || n.hash.length >= 7))
        .map((n) => ({
            name: n.name,
            enabled: n.enabled !== false,
            url: isSafeUrl(n.remote) ? n.remote : '',
            // list() truncates to 7 chars for display; only accept full hashes.
            commit: COMMIT_RE.test(String(n.hash || '')) ? String(n.hash) : ''
        }));
    const pkgLines = Array.isArray(packages)
        ? packages
              .map((line) => String(line).trim())
              .filter((line) => line && !/[\r\n\0]/.test(line))
              .filter((line) => !(line.startsWith('-') && !line.startsWith('-e ')))
              .slice(0, MAX_PACKAGES)
        : [];
    const snapshot = {
        version: SNAPSHOT_VERSION,
        created: new Date().toISOString(),
        note: String(note || '')
            .trim()
            .slice(0, 200),
        source: SOURCE_RE.test(String(source || '')) ? source : 'manual',
        core: { commit: core.commit, branch: core.branch },
        nodes,
        packages: pkgLines
    };
    // Re-parse through the strict validator so a bad assembly can never be written.
    return parseSnapshot(JSON.stringify(snapshot));
}

/**
 * Capture is safe while ComfyUI runs (git reads + pip freeze only), so callers
 * may also use it as a before-update checkpoint.
 */
async function capture({
    comfyRoot,
    gitExe,
    pythonExe,
    items,
    envService,
    run,
    note,
    source,
    onLog,
    readFullCommit
}) {
    if (!comfyRoot) fail('NO_COMFY_DIR', '未确定 ComfyUI 目录');
    const core = await readCoreState(run, gitExe, path.join(comfyRoot, 'ComfyUI'));
    // custom-nodes list() returns a 7-char abbreviated hash (display-oriented);
    // a snapshot must pin FULL commits or restore has nothing to check out. The
    // caller injects readFullCommit(dirName) so this module stays decoupled from
    // the custom_nodes path layout and the git object reader.
    let enriched = items || [];
    if (typeof readFullCommit === 'function') {
        enriched = await Promise.all(
            (items || []).map(async (item) => {
                if (!item.isGit) return item;
                try {
                    const full = await readFullCommit(item.dirName);
                    return full ? { ...item, hash: full } : item;
                } catch (_error) {
                    return item;
                }
            })
        );
    }
    let packages = [];
    if (pythonExe && envService) {
        try {
            const result = await envService.runStreaming(pythonExe, envService.pipArgs('freeze'), {
                onLine: () => {},
                timeoutMs: 180000
            });
            if (result.code === 0) {
                packages = (result.output || '').split(/\r?\n/).filter(Boolean);
            } else if (onLog) {
                onLog('[Snapshot] pip freeze 失败，快照将不含包清单');
            }
        } catch (_error) {
            if (onLog) onLog('[Snapshot] pip freeze 异常，快照将不含包清单');
        }
    }
    const snapshot = assembleSnapshot({ core, items: enriched, packages, note, source });
    return { snapshot, written: writeSnapshot(comfyRoot, snapshot) };
}

/**
 * Replay a snapshot onto the install. Callers hold the restore lock (markRestoring)
 * and must have stopped ComfyUI; the lock is verified here once more so a
 * refactor cannot silently drop it.
 * fetchAndCheckoutNode / renameNode / installPackages are injected so the IPC
 * layer keeps ownership of mirror candidates, setEnabled bookkeeping and pip args.
 */
async function restore({
    comfyRoot,
    snapshot,
    plan,
    fetchAndCheckoutNode,
    checkoutCore,
    renameNode,
    installPackages,
    onProgress = () => {},
    onLog = () => {}
}) {
    if (!isRestoring(comfyRoot)) fail('BUG', 'restore 必须在恢复锁内调用');
    const report = {
        core: 'skipped',
        nodes: [],
        missing: plan.missing,
        packages: 'skipped'
    };
    const steps = (plan.coreCheckout ? 1 : 0) + plan.nodeActions.length + (plan.packages ? 1 : 0) + 1;
    let done = 0;
    const tick = (label) => {
        done += 1;
        onProgress({ percent: Math.min(99, Math.round((done / steps) * 100)), label });
    };
    if (plan.coreCheckout) {
        try {
            await checkoutCore(plan.coreCheckout);
            report.core = 'restored';
            onLog(`[Snapshot] 内核已回到 ${plan.coreCheckout.slice(0, 7)}`);
        } catch (error) {
            report.core = 'failed';
            onLog(`[Snapshot] 内核回退失败：${error.message}`);
        }
        tick('core');
    } else if (plan.coreReason) {
        onLog(`[Snapshot] 内核 ${plan.coreReason === 'already' ? '已在目标提交' : '未记录提交，跳过'}`);
    }
    for (const action of plan.nodeActions) {
        const entry = { name: action.name, checkout: 'skipped', toggle: 'skipped' };
        if (action.actions.includes('checkout')) {
            try {
                await fetchAndCheckoutNode(action);
                entry.checkout = 'restored';
            } catch (error) {
                entry.checkout = 'failed';
                onLog(`[Snapshot] 节点 ${action.name} 回退失败：${error.message}`);
            }
        }
        if (action.actions.includes('enable') || action.actions.includes('disable')) {
            try {
                await renameNode(action);
                entry.toggle = 'restored';
            } catch (error) {
                entry.toggle = 'failed';
                onLog(`[Snapshot] 节点 ${action.name} 启停切换失败：${error.message}`);
            }
        }
        report.nodes.push(entry);
        tick(action.name);
    }
    if (plan.packages) {
        try {
            await installPackages(snapshot);
            report.packages = 'restored';
        } catch (error) {
            report.packages = 'failed';
            onLog(`[Snapshot] 依赖回退失败：${error.message}`);
        }
        tick('packages');
    }
    onProgress({ percent: 100, label: 'done' });
    return report;
}

module.exports = {
    SNAPSHOT_VERSION,
    SNAPSHOT_DIR_SEGMENTS,
    MAX_SNAPSHOTS,
    COMMIT_RE,
    isValidSnapshotNodeName,
    isSafeUrl,
    parseSnapshot,
    serializeSnapshot,
    snapshotFileName,
    isSnapshotFileName,
    buildRestorePlan,
    markRestoring,
    isRestoring,
    assertIdle,
    summarize,
    snapshotDir,
    listSnapshotFiles,
    writeSnapshot,
    readCoreState,
    assembleSnapshot,
    capture,
    restore
};

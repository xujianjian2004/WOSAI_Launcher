'use strict';

/**
 * Custom node (extension) management.
 *
 * ComfyUI loads everything inside `ComfyUI/custom_nodes`. A directory whose
 * name ends with `.disabled` is skipped by ComfyUI, which is how extensions are
 * switched off without losing the files.
 *
 * Uninstall moves the directory into `.vlauncher-trash` next to the launcher,
 * not into `custom_nodes`, so ComfyUI never scans it. Older builds kept that
 * trash inside `custom_nodes`; migrateLegacyTrash() moves it out on first use.
 */

const path = require('path');
const fs = require('fs');
const { fail, renameWithRetry, run, readRemoteUrl, formatDate, mapLimit } = require('./child-run.cjs');
const { readGitMeta } = require('./git-meta.cjs');
const {
    normalizeRepoUrl,
    dirNameFromUrl,
    firstLine,
    cloneCandidates,
    removeDirQuiet,
    clone
} = require('./custom-nodes-repos.cjs');
const { searchRegistry } = require('./extension-registry.cjs');

const DISABLED_SUFFIX = '.disabled';
const TRASH_DIR = '.vlauncher-trash';
const SKIP_NAMES = new Set(['__pycache__', 'node_modules', TRASH_DIR]);

// The official Comfy registry powers the "install new extension" list.

function nodesDir(comfyRoot) {
    return path.join(comfyRoot, 'ComfyUI', 'custom_nodes');
}

/** Recoverable uninstall target: beside the launcher, outside ComfyUI's scan. */
function trashDir(comfyRoot) {
    return path.join(comfyRoot, TRASH_DIR);
}

/**
 * Earlier versions put the trash inside custom_nodes, where ComfyUI scans for
 * extensions. Move anything left there out of the way, once.
 */
function migrateLegacyTrash(comfyRoot) {
    const legacy = path.join(nodesDir(comfyRoot), TRASH_DIR);
    if (!fs.existsSync(legacy)) return;
    const trash = trashDir(comfyRoot);
    try {
        fs.mkdirSync(trash, { recursive: true });
        for (const entry of fs.readdirSync(legacy)) {
            const from = path.join(legacy, entry);
            const to = path.join(trash, entry);
            // A name collision means this entry was already migrated once.
            if (fs.existsSync(to)) continue;
            fs.renameSync(from, to);
        }
        fs.rmdirSync(legacy);
    } catch (_error) {
        // Leave the rest for the next attempt; the legacy folder is skipped by the
        // listing and by ComfyUI (it has no __init__.py at its root).
    }
}

/**
 * HEAD metadata for a node. Fast path reads .git files directly (no spawn);
 * only repos with layouts we cannot parse fall back to one `git log` call.
 */
async function readGitInfo(dir, gitExe) {
    const meta = await readGitMeta(dir);
    if (meta)
        return { hash: meta.hash, date: formatDate(meta.iso), message: meta.message, branch: meta.branch };
    if (!gitExe) return null;
    try {
        const out = await run(gitExe, ['-C', dir, 'log', '-1', '--format=%h%x1f%cI%x1f%s%x1f%D'], {
            timeoutMs: 15000
        });
        const line = out.trim();
        if (!line) return null;
        const [hash = '', iso = '', message = '', refs = ''] = line.split('\x1f');
        const head = refs.match(/HEAD -> ([^,\s]+)/);
        return {
            hash,
            date: formatDate(iso),
            message: message.trim(),
            branch: head ? head[1] : 'HEAD'
        };
    } catch (_error) {
        return null;
    }
}

// list() spawns one `git log` per custom_node (and reads each .git/config), so a
// 30+ node install costs dozens of subprocesses. It is called on every Versions-tab
// mount and after every mutation, but the directory rarely changes between two
// consecutive visits, so a short TTL absorbs the re-renders. Mutating operations
// (install/update/checkout/enable/disable/uninstall) call invalidateList() so the
// next read is fresh; the TTL only bounds staleness from *external* changes.
const LIST_TTL = 30 * 1000;
let listCache = null; // { comfyRoot, gitExe, at, result }

function invalidateList() {
    listCache = null;
}

async function list({ comfyRoot, gitExe }) {
    if (
        listCache &&
        listCache.comfyRoot === comfyRoot &&
        listCache.gitExe === gitExe &&
        Date.now() - listCache.at < LIST_TTL
    ) {
        return listCache.result;
    }
    const root = nodesDir(comfyRoot);
    // An older build may still have the trash inside custom_nodes: move it out
    // before ComfyUI gets a chance to scan it again.
    migrateLegacyTrash(comfyRoot);
    if (!fs.existsSync(root)) {
        const result = { ok: false, code: 'NO_CUSTOM_NODES_DIR', dir: root, items: [] };
        // Do not cache a missing directory: it appears the moment an install lands.
        return result;
    }

    const entries = (await fs.promises.readdir(root, { withFileTypes: true }))
        .filter((entry) => !SKIP_NAMES.has(entry.name) && !entry.name.startsWith('.'))
        .filter((entry) => {
            if (entry.isDirectory()) return true;
            if (!entry.isSymbolicLink()) return false;
            // Junctions (shared node packs) are valid and common on Windows.
            try {
                return fs.statSync(path.join(root, entry.name)).isDirectory();
            } catch (_error) {
                return false;
            }
        });

    const items = await mapLimit(entries, 8, async (entry) => {
        const dirName = entry.name;
        const enabled = !dirName.toLowerCase().endsWith(DISABLED_SUFFIX);
        const name = enabled ? dirName : dirName.slice(0, -DISABLED_SUFFIX.length);
        const dir = path.join(root, dirName);
        const isGit = fs.existsSync(path.join(dir, '.git'));
        const info = isGit ? await readGitInfo(dir, gitExe) : null;
        return {
            name,
            dirName,
            enabled,
            isGit,
            remote: isGit ? readRemoteUrl(dir) : '',
            branch: info ? info.branch : '',
            hash: info ? info.hash : '',
            date: info ? info.date : '',
            message: info ? info.message : '',
            hasRequirements: fs.existsSync(path.join(dir, 'requirements.txt'))
        };
    });

    items.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    const result = { ok: true, dir: root, items };
    listCache = { comfyRoot, gitExe, at: Date.now(), result };
    return result;
}

/** Split git output into real entries, dropping advisory noise. */
function gitLines(text) {
    return String(text || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !/^warning:/i.test(line) && !/^hint:/i.test(line));
}

/**
 * An interrupted clone/checkout can leave a repo without `.git/index`. Every
 * tracked file then looks deleted, and content-based diffs on partial clones
 * (blob:none) try to lazy-fetch every blob. Rebuild the index from HEAD
 * without touching the working tree; returns true when a rebuild happened.
 */
async function rebuildMissingIndex({ gitExe, target }) {
    const gitDir = path.join(target, '.git');
    try {
        if (!fs.statSync(gitDir).isDirectory()) return false;
    } catch (_error) {
        return false;
    }
    if (fs.existsSync(path.join(gitDir, 'index'))) return false;
    await run(gitExe, ['-C', target, 'read-tree', 'HEAD'], { timeoutMs: 60000 });
    return true;
}

/** Restore paths from the index in argv-sized chunks. */
async function checkoutPaths({ gitExe, target, files, timeoutMs = 120000 }) {
    for (let i = 0; i < files.length; i += 100) {
        await run(
            gitExe,
            ['--literal-pathspecs', '-C', target, 'checkout', '--', ...files.slice(i, i + 100)],
            { timeoutMs }
        );
    }
}

/** Split `git diff --name-status` output into deleted and modified paths. */
function splitDiffStatus(text) {
    const deleted = [];
    const modified = [];
    for (const line of gitLines(text)) {
        const tab = line.indexOf('\t');
        if (tab < 0) continue;
        const status = line.slice(0, tab).trim();
        const file = line.slice(tab + 1);
        if (!file) continue;
        if (status.startsWith('D')) deleted.push(file);
        else modified.push(file);
    }
    return { deleted, modified };
}

/** Resolve a node directory from an untrusted name without escaping custom_nodes. */
function resolveNode(root, dirName) {
    if (
        typeof dirName !== 'string' ||
        !dirName ||
        dirName.includes('/') ||
        dirName.includes('\\') ||
        dirName === '.' ||
        dirName === '..'
    ) {
        fail('INVALID_NAME', 'Invalid extension directory');
    }
    const target = path.join(root, dirName);
    if (!target.startsWith(root + path.sep)) fail('INVALID_NAME', 'Invalid extension directory');
    if (!fs.existsSync(target)) fail('NOT_FOUND', 'Extension directory not found');
    return target;
}

function setEnabled({ comfyRoot, dirName, enabled }) {
    const root = nodesDir(comfyRoot);
    const current = resolveNode(root, dirName);
    const isDisabled = dirName.toLowerCase().endsWith(DISABLED_SUFFIX);
    if (enabled === !isDisabled) return { ok: true, dirName };

    const next = enabled ? dirName.slice(0, -DISABLED_SUFFIX.length) : dirName + DISABLED_SUFFIX;
    const target = path.join(root, next);
    if (fs.existsSync(target)) fail('TARGET_EXISTS', `A directory named ${next} already exists`);
    renameWithRetry(current, target);
    return { ok: true, dirName: next };
}

function uninstall({ comfyRoot, dirName }) {
    migrateLegacyTrash(comfyRoot);
    const root = nodesDir(comfyRoot);
    const current = resolveNode(root, dirName);
    const trash = trashDir(comfyRoot);
    fs.mkdirSync(trash, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const target = path.join(trash, `${dirName}-${stamp}`);
    renameWithRetry(current, target);
    return { ok: true, trashPath: target };
}

// Windows keeps every loaded .pyd/.dll open, so a pip install that replaces one
// while ComfyUI is running dies with WinError 5 after having already uninstalled
// whatever it replaced — a half-mutated venv, not a clean no-op. Surface that
// specific failure with the locked file so the UI can say "stop ComfyUI first"
// instead of dumping 60 lines of pip log.
const PIP_LOCK_RE = /WinError\s*5|Access is denied|拒绝访问|being used by another process|正由另一进程使用/i;

/** Map pip output to a DEPENDENCY_LOCKED error when a file was busy, else null. */
function lockedDependencyError(output) {
    const text = String(output || '');
    if (!PIP_LOCK_RE.test(text)) return null;
    const file = (text.match(/['"]([^\s'"]*?(?:\.pyd|\.dll))['"]/i) || [])[1];
    const hint = file ? ` (${file.split(/[\\/]/).pop()})` : '';
    return Object.assign(
        new Error(
            `Dependency install failed: a file in the Python environment is locked by a running process${hint}. Stop ComfyUI and update this extension again.`
        ),
        { code: 'DEPENDENCY_LOCKED' }
    );
}

async function installDependencies({ dir, pythonExe, settings, onLog }) {
    const requirements = path.join(dir, 'requirements.txt');
    if (!fs.existsSync(requirements)) return { installed: false };
    if (!pythonExe) fail('MISSING_PYTHON', 'Python interpreter not found');
    const args = [
        '-s',
        '-m',
        'pip',
        'install',
        '--disable-pip-version-check',
        '--no-input',
        '-r',
        requirements
    ];
    const mirror =
        settings && settings.usePypiMirror
            ? settings.pypiMirrorUrl || 'https://pypi.tuna.tsinghua.edu.cn/simple'
            : '';
    if (mirror) args.push('--index-url', mirror);
    try {
        await run(pythonExe, args, { cwd: dir, timeoutMs: 900000, onLog });
    } catch (error) {
        const locked = lockedDependencyError(error.message);
        if (locked) {
            // Keep the pip tail for the console log (onLog already streamed it), but
            // report the short actionable sentence through the error channel.
            locked.pipOutput = error.message;
            throw locked;
        }
        // Mirror-lag defense (shared rule with the env page): "no matching
        // distribution" against a mirror is usually a sync delay, not a bad
        // requirement — retry once against the official index.
        if (!require('./env-service.cjs').needsOfficialFallback(error.message, mirror)) throw error;
        const OFFICIAL = require('./env-service.cjs').OFFICIAL_PYPI_INDEX;
        if (onLog) onLog(`[pip] 镜像源缺少目标版本（疑似同步滞后），回退官方 PyPI 重试：${OFFICIAL}`);
        await run(
            pythonExe,
            [
                '-s',
                '-m',
                'pip',
                'install',
                '--disable-pip-version-check',
                '--no-input',
                '-r',
                requirements,
                '--index-url',
                OFFICIAL
            ],
            { cwd: dir, timeoutMs: 900000, onLog }
        );
    }
    return { installed: true };
}

async function install({
    comfyRoot,
    gitExe,
    pythonExe,
    settings,
    url,
    onLog = () => {},
    onProgress = () => {}
}) {
    if (!gitExe) fail('MISSING_GIT', 'Git is required to install extensions');
    const repo = normalizeRepoUrl(url);
    const dirName = dirNameFromUrl(repo);
    const root = nodesDir(comfyRoot);
    fs.mkdirSync(root, { recursive: true });
    const target = path.join(root, dirName);
    if (fs.existsSync(target)) fail('ALREADY_EXISTS', `${dirName} is already installed`);

    // Work in a staging folder and rename once, at the very end. Installing is
    // then all-or-nothing: no half-cloned node under the real name, and a
    // leftover from an interrupted run is simply cleared.
    const staging = path.join(root, `.vlauncher-installing-${dirName}`);
    if (fs.existsSync(staging)) await removeDirQuiet(staging);

    const candidates = cloneCandidates(repo, settings);

    // Clone owns 3..55%, dependency installation 55..95%, and the final stretch
    // is the post-checkout bookkeeping. Git prints its own percentages for the
    // heavy steps, but the number is also nudged forward on every output line and
    // on a timer so it keeps moving while a candidate silently times out.
    let percent = 3;
    let stage = 'clone';
    let lastReported = 0;
    const report = (nextStage, next, force = false) => {
        const ceiling = nextStage === 'clone' ? 50 : 92;
        stage = nextStage;
        percent = Math.max(percent, Math.min(next, ceiling));
        if (!force && Date.now() - lastReported < 900 && percent < ceiling) return;
        lastReported = Date.now();
        onProgress({ stage, percent });
    };
    onProgress({ stage, percent });
    const creep = setInterval(() => report(stage, percent + 1, true), 1500);

    const progressNoise =
        /^(remote:\s*)?(Enumerating|Counting|Compressing|Receiving|Resolving|Updating files|Checking out files|Total)/;
    const cloneLog = (line) => {
        if (!progressNoise.test(String(line).trim())) onLog(line.slice(0, 500));
        const hits = [
            ...String(line).matchAll(
                /(?:Receiving objects|Resolving deltas|Updating files|Checking out files):\s+(\d+)%/g
            )
        ];
        if (hits.length) {
            const gitPercent = Math.max(...hits.map((hit) => Number(hit[1])));
            report('clone', 5 + Math.round(gitPercent * 0.5));
        } else if (String(line).trim()) {
            report('clone', percent + 1);
        }
    };

    try {
        let lastError = null;
        let cloned = false;
        for (let index = 0; index < candidates.length && !cloned; index += 1) {
            const candidate = candidates[index];
            const label = index === 0 ? 'Cloning' : 'Retrying clone';
            onLog(`[Extensions] ${label} (${index + 1}/${candidates.length}): ${candidate}`);
            try {
                // A blocked direct connection stays silent, a healthy one streams
                // progress; the idle timeout tells them apart in about a minute.
                const idleTimeout = /^https?:\/\/(www\.)?github\.com\//i.test(candidate) ? 60000 : 90000;
                await clone(gitExe, candidate, staging, cloneLog, idleTimeout);
                cloned = true;
            } catch (error) {
                lastError = error;
                onLog(`[Extensions] Attempt failed: ${firstLine(error.message)}`);
                if (fs.existsSync(staging) && !(await removeDirQuiet(staging))) {
                    fail(
                        'TARGET_LOCKED',
                        `Could not clear the partial download of ${dirName}; close any program using it and try again`
                    );
                }
            }
        }
        if (!cloned) {
            fail('CLONE_FAILED', lastError ? firstLine(lastError.message) : 'clone failed');
        }

        report('deps', 55, true);
        const depsLog = (line) => {
            onLog(line);
            if (
                /^(Collecting|Downloading|Installing collected packages|Building wheel)/.test(
                    String(line).trim()
                )
            ) {
                report('deps', percent + 2, true);
            }
        };
        const deps = await installDependencies({ dir: staging, pythonExe, settings, onLog: depsLog });
        if (fs.existsSync(target)) fail('ALREADY_EXISTS', `${dirName} is already installed`);
        // The clone may have come through an accelerator; keep origin canonical so
        // the mirror path never ends up in .git/config or in the UI.
        try {
            await run(gitExe, ['-C', staging, 'remote', 'set-url', 'origin', repo], {
                timeoutMs: 30000,
                onLog
            });
        } catch (error) {
            onLog(`[Extensions] Could not reset origin: ${firstLine(error.message)}`);
        }
        try {
            fs.renameSync(staging, target);
        } catch (error) {
            fail('TARGET_LOCKED', `Could not move ${dirName} into custom_nodes: ${firstLine(error.message)}`);
        }
        onProgress({ stage: 'done', percent: 100 });
        return { ok: true, name: dirName, dirName, dependenciesInstalled: deps.installed };
    } catch (error) {
        // Nothing is installed unless the whole chain succeeded.
        await removeDirQuiet(staging);
        throw error;
    } finally {
        clearInterval(creep);
    }
}

/** True when `refs/heads/<name>` exists locally. */
async function hasLocalBranch(gitExe, dir, name) {
    try {
        await run(gitExe, ['-C', dir, 'rev-parse', '--verify', '--quiet', `refs/heads/${name}`], {
            timeoutMs: 30000
        });
        return true;
    } catch (_error) {
        return false;
    }
}

/**
 * Default branch of `origin`, cheap first: the clone-time symbolic ref
 * (`refs/remotes/origin/HEAD`) is exact for every normal clone; only when it
 * is missing (older clones, remotes renamed) does this fall back to one
 * `ls-remote --symref` round-trip. Returns '' when neither answers — the
 * caller then reports DETACHED_HEAD instead of running a pull that must fail.
 */
async function resolveRemoteDefaultBranch(gitExe, dir) {
    try {
        const out = await run(gitExe, ['-C', dir, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], {
            timeoutMs: 30000
        });
        const match = String(out || '')
            .trim()
            .match(/refs\/remotes\/origin\/(.+)$/);
        if (match) return match[1].trim();
    } catch (_error) {
        /* no cached remote HEAD — try the network below */
    }
    try {
        const out = await run(gitExe, ['-C', dir, 'ls-remote', '--symref', 'origin', 'HEAD'], {
            timeoutMs: 60000
        });
        const match = String(out || '').match(/ref:\s+refs\/heads\/(.+?)\s+HEAD/);
        if (match) return match[1].trim();
    } catch (_error) {
        /* unreachable remote or no HEAD symref */
    }
    return '';
}

async function update({
    comfyRoot,
    gitExe,
    pythonExe,
    settings,
    dirName,
    onLog = () => {},
    onProgress = () => {}
}) {
    if (!gitExe) fail('MISSING_GIT', 'Git is required to update extensions');
    const root = nodesDir(comfyRoot);
    const target = resolveNode(root, dirName);
    if (!fs.existsSync(path.join(target, '.git'))) fail('NOT_GIT', 'This extension is not a git repository');
    onProgress({ stage: 'prepare', percent: 8 });

    // `git status` also reports stale stat entries and untracked scratch files
    // (__pycache__, generated dirs). Neither can be damaged by a fast-forward, yet
    // both used to block every update, so only real edits against HEAD count now.
    // A repo left without an index by an interrupted checkout is rebuilt from
    // HEAD first, otherwise every tracked file would look deleted.
    const repairedIndex = await rebuildMissingIndex({ gitExe, target });
    if (repairedIndex) onLog('[Extensions] Rebuilt missing git index from HEAD');
    try {
        await run(gitExe, ['-C', target, 'update-index', '--refresh'], { timeoutMs: 60000 });
    } catch (_error) {
        /* refresh is best effort */
    }

    // `--name-status` compares object ids and never reads blob contents, so a
    // partial clone (blob:none) does not lazy-fetch the world here. Reading
    // contents is bounded to the small CRLF re-check below.
    const { deleted, modified } = splitDiffStatus(
        await run(
            gitExe,
            ['-C', target, '-c', 'core.quotepath=false', 'diff', 'HEAD', '--no-renames', '--name-status'],
            { timeoutMs: 120000 }
        )
    );
    let changedPaths = [...modified, ...deleted];
    if (repairedIndex) {
        // An index-less repo is an interrupted checkout: tracked files may be
        // missing or stale from the previous commit. Bring them back to HEAD;
        // untracked user files are never touched.
        if (changedPaths.length) {
            await checkoutPaths({ gitExe, target, files: changedPaths });
            onLog(`[Extensions] Restored ${changedPaths.length} tracked file(s) to match HEAD`);
        }
        changedPaths = [];
    }

    // Some plugin repos commit their compiled caches (__pycache__/*.pyc). Python
    // rewrites those on every run, so they look "dirty" forever and blocked every
    // update (measured: ComfyUI-Apt_Preset LOCAL_CHANGES). They are regenerable
    // build output, never user edits: drop them from the guard and restore them
    // first so a fast-forward that touches a .pyc cannot fail either.
    const pycRe = /(^|\/)__pycache__\/|\.py[co]$/i;
    const stalePyc = changedPaths.filter((f) => pycRe.test(f));
    let dirty = changedPaths.filter((f) => !pycRe.test(f));
    if (stalePyc.length) {
        try {
            await checkoutPaths({ gitExe, target, files: stalePyc, timeoutMs: 60000 });
            onLog(`[Extensions] Discarded ${stalePyc.length} regenerated .pyc change(s) tracked by git`);
        } catch (_error) {
            /* best effort; the merge below reports real conflicts */
        }
    }
    // Windows checkouts can differ from HEAD only by CRLF. Re-check a small
    // candidate set with --ignore-cr-at-eol; larger sets are treated as real
    // edits so a huge repo cannot trigger a blob-fetch storm.
    if (dirty.length && dirty.length <= 20) {
        try {
            const stillDirty = new Set(
                gitLines(
                    await run(
                        gitExe,
                        [
                            '--literal-pathspecs',
                            '-C',
                            target,
                            '-c',
                            'core.quotepath=false',
                            'diff',
                            'HEAD',
                            '--ignore-cr-at-eol',
                            '--name-only',
                            '--',
                            ...dirty
                        ],
                        { timeoutMs: 120000 }
                    )
                )
            );
            dirty = dirty.filter((file) => stillDirty.has(file));
        } catch (_error) {
            /* keep the conservative list */
        }
    }
    if (dirty.length) {
        const sample = dirty.slice(0, 3).join(', ');
        fail(
            'LOCAL_CHANGES',
            `${dirty.length} file(s) have local edits (${sample}${dirty.length > 3 ? ', …' : ''}). Commit or discard them before updating.`
        );
    }

    const before = await readGitInfo(target, gitExe);
    const branch = before && before.branch && before.branch !== 'HEAD' ? before.branch : '';

    // Detached HEAD (the normal state after 指定版本/回滚 checked out a commit):
    // a bare `git pull --ff-only` can never work there — git refuses with
    // "You are not currently on a branch", which is what failed the whole bulk
    // update on 2026-12-25. Resolving the remote's default branch lets the
    // update re-attach to it (keeping any local branch, fast-forward only) and
    // then continue like any branch checkout.
    let reattachBranch = '';
    if (!branch) reattachBranch = await resolveRemoteDefaultBranch(gitExe, target);
    if (!branch && !reattachBranch) {
        fail(
            'DETACHED_HEAD',
            'Repository is pinned to a specific commit and its remote default branch could not be resolved. Return it to a branch (版本页 → 最新) before updating.'
        );
    }

    // Fast-forward from the configured mirror when one is enabled; when it is
    // not, still fall back to it if the direct connection fails (GitHub is not
    // reachable from every network).
    // Try the user's mirror first, then the accelerators, then the origin.
    const repoUrl = readRemoteUrl(target);
    const effectiveBranch = branch || reattachBranch;
    const pullFrom = async (url) => {
        if (url && effectiveBranch) {
            await run(gitExe, ['-C', target, 'fetch', '--no-tags', url, effectiveBranch], {
                timeoutMs: 600000,
                onLog
            });
            if (!branch) {
                onLog(`[Extensions] Detached HEAD — re-attaching to default branch "${reattachBranch}"`);
                const hasLocal = await hasLocalBranch(gitExe, target, reattachBranch);
                if (hasLocal) {
                    // Keep the existing branch and fast-forward it; never reset
                    // over local commits (a divergence reports, like any ff fail).
                    await run(gitExe, ['-C', target, 'checkout', reattachBranch], {
                        timeoutMs: 300000,
                        onLog
                    });
                    await run(gitExe, ['-C', target, 'merge', '--ff-only', 'FETCH_HEAD'], {
                        timeoutMs: 300000,
                        onLog
                    });
                } else {
                    await run(gitExe, ['-C', target, 'checkout', '-b', reattachBranch, 'FETCH_HEAD'], {
                        timeoutMs: 300000,
                        onLog
                    });
                }
                return;
            }
            await run(gitExe, ['-C', target, 'merge', '--ff-only', 'FETCH_HEAD'], {
                timeoutMs: 300000,
                onLog
            });
            return;
        }
        await run(gitExe, ['-C', target, 'pull', '--ff-only'], { timeoutMs: 600000, onLog });
    };

    onProgress({ stage: 'git', percent: 24 });
    const candidates = effectiveBranch ? cloneCandidates(repoUrl || 'origin', settings) : [''];
    let pulled = false;
    let lastError = null;
    for (const candidate of candidates) {
        try {
            if (candidate) onLog(`[Extensions] Fetching from ${candidate}`);
            await pullFrom(candidate);
            pulled = true;
            break;
        } catch (error) {
            lastError = error;
            onLog(`[Extensions] Fetch failed: ${firstLine(error.message)}`);
        }
    }
    if (!pulled) throw lastError || new Error('fetch failed');
    onProgress({ stage: 'git', percent: 58 });

    const after = await readGitInfo(target, gitExe);
    const changed = Boolean(before && after && before.hash !== after.hash);
    let deps = { installed: false };
    if (changed) {
        onProgress({ stage: 'deps', percent: 70 });
        deps = await installDependencies({ dir: target, pythonExe, settings, onLog });
        onProgress({ stage: 'deps', percent: 92 });
    }
    onProgress({ stage: 'done', percent: 100 });
    return {
        ok: true,
        dirName,
        changed,
        hash: after ? after.hash : '',
        dependenciesInstalled: deps.installed
    };
}

async function refs({ comfyRoot, gitExe, dirName }) {
    if (!gitExe) fail('MISSING_GIT', 'Git is required');
    const target = resolveNode(nodesDir(comfyRoot), dirName);
    if (!fs.existsSync(path.join(target, '.git'))) fail('NOT_GIT', 'This extension is not a git repository');
    const tags = (await run(gitExe, ['-C', target, 'tag', '--sort=-creatordate'], { timeoutMs: 60000 }))
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 80);
    const current = await readGitInfo(target, gitExe);
    return { ok: true, tags, current: current ? current.branch : '' };
}

async function checkout({
    comfyRoot,
    gitExe,
    pythonExe,
    settings,
    dirName,
    ref: targetRef,
    onLog = () => {}
}) {
    if (!gitExe) fail('MISSING_GIT', 'Git is required');
    // Reject whitespace/shell metachars AND any leading dash: `git checkout -f …`
    // would turn a "version reference" into git flags (there is no shell, but the
    // ref is passed as a bare argv token).
    if (
        typeof targetRef !== 'string' ||
        !targetRef.trim() ||
        /[\s;|&]/.test(targetRef) ||
        targetRef.trim().startsWith('-')
    ) {
        fail('INVALID_REF', 'Invalid version reference');
    }
    const target = resolveNode(nodesDir(comfyRoot), dirName);
    await run(gitExe, ['-C', target, 'fetch', '--tags', '--quiet'], { timeoutMs: 600000, onLog });
    await run(gitExe, ['-C', target, 'checkout', targetRef.trim(), '--quiet'], { timeoutMs: 300000, onLog });
    const deps = await installDependencies({ dir: target, pythonExe, settings, onLog });
    return { ok: true, dirName, ref: targetRef.trim(), dependenciesInstalled: deps.installed };
}

const { createUpdateService } = require('./custom-nodes-updates.cjs');
const updateService = createUpdateService({ nodesDir, resolveNode });
const { checkUpdates, forgetUpdates, lsRemoteTargets } = updateService;

const { createRequirementsService } = require('./custom-nodes-requirements.cjs');
const requirementsService = createRequirementsService({
    nodesDir,
    trashDirName: TRASH_DIR,
    disabledSuffix: DISABLED_SUFFIX
});
const { checkRequirements, parseRequirements } = requirementsService;

module.exports = {
    nodesDir,
    list,
    invalidateList,
    setEnabled,
    uninstall,
    install,
    update,
    checkUpdates,
    lsRemoteTargets,
    forgetUpdates,
    refs,
    checkout,
    searchRegistry,
    lockedDependencyError,
    parseRequirements,
    checkRequirements
};

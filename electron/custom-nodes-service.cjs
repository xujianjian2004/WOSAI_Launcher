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
const { spawn } = require('child_process');
const { createLineDecoder } = require('./encoding.cjs');

const DISABLED_SUFFIX = '.disabled';
const TRASH_DIR = '.vlauncher-trash';
const SKIP_NAMES = new Set(['__pycache__', 'node_modules', TRASH_DIR]);

// The official Comfy registry powers the "install new extension" list.
const REGISTRY_BASE = 'https://api.comfy.org';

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

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

/**
 * Windows keeps a directory busy for a few milliseconds after a process wrote
 * into it (antivirus, indexer), so a rename can fail with EPERM even though
 * nothing of ours holds the folder. Retry briefly before giving up.
 */
function renameWithRetry(from, to, attempts = 6) {
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      if (error.code !== 'EPERM' && error.code !== 'EACCES' && error.code !== 'EBUSY') throw error;
      lastError = error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 80 * (attempt + 1));
    }
  }
  throw lastError;
}

function run(exe, args, { cwd, timeoutMs = 120000, idleTimeoutMs = 0, onLog = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    if (!exe) {
      reject(Object.assign(new Error('missing executable'), { code: 'MISSING_EXECUTABLE' }));
      return;
    }
    const child = spawn(exe, args, {
      cwd,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', GIT_TERMINAL_PROMPT: '0' },
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    let timedOut = false;
    let settled = false;
    // A git wrapper can leave a grandchild (git-remote-https) holding the
    // pipes after the parent exits, in which case 'close' never fires. Always
    // settle the promise, even if that means abandoning the process.
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (idle) clearInterval(idle);
      if (error) reject(error);
      else resolve(value);
    };
    let lastOutput = Date.now();
    const abort = code => {
      timedOut = true;
      child.kill();
      const error = new Error((output || '').trim() || code);
      error.code = code;
      finish(error);
    };
    const timer = setTimeout(() => abort('PROCESS_TIMEOUT'), timeoutMs);
    // A clone that stops printing for a while is dead, not slow: git reports
    // progress continuously while it transfers.
    const idle = idleTimeoutMs
      ? setInterval(() => {
          if (Date.now() - lastOutput > idleTimeoutMs) abort('IDLE_TIMEOUT');
        }, 5000)
      : null;
    for (const stream of [child.stdout, child.stderr]) {
      const decoder = createLineDecoder();
      const append = line => {
        lastOutput = Date.now();
        output = (output + line + '\n').slice(-65536);
        onLog(line);
      };
      stream.on('data', data => decoder.push(data).forEach(append));
      stream.on('end', () => decoder.flush().forEach(append));
    }
    child.on('error', error => finish(error));
    child.on('close', code => {
      if (code === 0 && !timedOut) {
        finish(null, output);
        return;
      }
      const reason = timedOut ? 'PROCESS_TIMEOUT' : `PROCESS_FAILED_${code}`;
      const error = new Error((output || '').trim() || reason);
      error.code = reason;
      finish(error);
    });
  });
}

/** Read the origin URL straight from .git/config (no git spawn needed). */
function readRemoteUrl(dir) {
  try {
    const text = fs.readFileSync(path.join(dir, '.git', 'config'), 'utf8');
    const section = text.match(/\[remote\s+"origin"\]\s*([\s\S]*?)(?:\n\s*\[|$)/);
    if (!section) return '';
    const url = section[1].match(/^\s*url\s*=\s*(.+)$/m);
    return url ? url[1].trim() : '';
  } catch (_error) {
    return '';
  }
}

function formatDate(iso) {
  if (!iso) return '';
  const value = new Date(iso);
  if (Number.isNaN(value.getTime())) return iso;
  const pad = n => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ` +
    `${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
}

/**
 * One git spawn per node: short hash, commit date, subject and ref decorations
 * (which tell us the branch, including detached HEAD).
 */
async function readGitInfo(dir, gitExe) {
  if (!gitExe) return null;
  try {
    const out = await run(gitExe, ['-C', dir, 'log', '-1', '--format=%h%x1f%cI%x1f%s%x1f%D'], { timeoutMs: 15000 });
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

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

async function list({ comfyRoot, gitExe }) {
  const root = nodesDir(comfyRoot);
  // An older build may still have the trash inside custom_nodes: move it out
  // before ComfyUI gets a chance to scan it again.
  migrateLegacyTrash(comfyRoot);
  if (!fs.existsSync(root)) {
    return { ok: false, code: 'NO_CUSTOM_NODES_DIR', dir: root, items: [] };
  }

  const entries = (await fs.promises.readdir(root, { withFileTypes: true }))
    .filter(entry => !SKIP_NAMES.has(entry.name) && !entry.name.startsWith('.'))
    .filter(entry => {
      if (entry.isDirectory()) return true;
      if (!entry.isSymbolicLink()) return false;
      // Junctions (shared node packs) are valid and common on Windows.
      try {
        return fs.statSync(path.join(root, entry.name)).isDirectory();
      } catch (_error) {
        return false;
      }
    });

  const items = await mapLimit(entries, 8, async entry => {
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
  return { ok: true, dir: root, items };
}

/** Split git output into real entries, dropping advisory noise. */
function gitLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !/^warning:/i.test(line) && !/^hint:/i.test(line));
}

/** Resolve a node directory from an untrusted name without escaping custom_nodes. */
function resolveNode(root, dirName) {
  if (typeof dirName !== 'string' || !dirName || dirName.includes('/') || dirName.includes('\\') || dirName === '.' || dirName === '..') {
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

  const next = enabled
    ? dirName.slice(0, -DISABLED_SUFFIX.length)
    : dirName + DISABLED_SUFFIX;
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

async function installDependencies({ dir, pythonExe, settings, onLog }) {
  const requirements = path.join(dir, 'requirements.txt');
  if (!fs.existsSync(requirements)) return { installed: false };
  if (!pythonExe) fail('MISSING_PYTHON', 'Python interpreter not found');
  const args = ['-s', '-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '-r', requirements];
  if (settings && settings.usePypiMirror) {
    args.push('--index-url', settings.pypiMirrorUrl || 'https://pypi.tuna.tsinghua.edu.cn/simple');
  }
  await run(pythonExe, args, { cwd: dir, timeoutMs: 900000, onLog });
  return { installed: true };
}

function normalizeRepoUrl(url) {
  const value = (url || '').trim().replace(/\.git$/, '').replace(/\/$/, '');
  if (!value) fail('INVALID_URL', 'Repository URL is required');
  if (!/^(https?:\/\/|git@)/i.test(value)) fail('INVALID_URL', 'Only http(s) or git@ repository URLs are supported');
  return value;
}

function dirNameFromUrl(url) {
  const base = url.split(/[\\/]/).pop() || '';
  const cleaned = base.replace(/\.git$/i, '').replace(/[^A-Za-z0-9._-]/g, '-');
  if (!cleaned || cleaned === '.' || cleaned === '..') fail('INVALID_URL', 'Cannot derive a folder name from the URL');
  return cleaned;
}

function withMirror(url, settings) {
  const useMirror = settings && (settings.useGithubMirror || settings.useGitHubProxy);
  if (!useMirror || !/^https?:\/\/github\.com\//i.test(url)) return '';
  const mirror = (settings.githubMirrorUrl || 'https://ghproxy.net/').replace(/\/$/, '');
  return `${mirror}/${url}`;
}

// GitHub is unreachable from some networks and a single accelerator can be
// stale or flaky, so a clone walks through several of them before giving up.
const ACCELERATOR_HOSTS = ['https://ghfast.top/', 'https://gh-proxy.com/'];

function firstLine(text) {
  return String(text || '').split(/\r?\n/).find(line => line.trim()) || '';
}

/** Ordered list of URLs to try for a clone: user preference first, direct last. */
function cloneCandidates(repo, settings) {
  const isGithub = /^https?:\/\/github\.com\//i.test(repo);
  if (!isGithub) return [repo];

  const accelerated = [];
  const configured = withMirror(repo, settings);
  if (configured) accelerated.push(configured);
  for (const host of ACCELERATOR_HOSTS) {
    const url = `${host.replace(/\/$/, '')}/${repo}`;
    if (!accelerated.includes(url)) accelerated.push(url);
  }
  const useMirror = settings && (settings.useGithubMirror || settings.useGitHubProxy);
  return useMirror ? [...accelerated, repo] : [repo, ...accelerated];
}

async function removeDirQuiet(dir) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (_error) {
      /* still locked, retry below */
    }
    if (!fs.existsSync(dir)) return true;
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  return !fs.existsSync(dir);
}

async function clone(gitExe, url, target, onLog, idleTimeoutMs = 90000) {
  await run(gitExe, ['clone', '--progress', '--depth', '1', url, target], {
    timeoutMs: 900000,
    idleTimeoutMs,
    onLog
  });
}

async function install({ comfyRoot, gitExe, pythonExe, settings, url, onLog = () => {}, onProgress = () => {} }) {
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

  const progressNoise = /^(remote:\s*)?(Enumerating|Counting|Compressing|Receiving|Resolving|Updating files|Checking out files|Total)/;
  const cloneLog = line => {
    if (!progressNoise.test(String(line).trim())) onLog(line.slice(0, 500));
    const hits = [...String(line).matchAll(/(?:Receiving objects|Resolving deltas|Updating files|Checking out files):\s+(\d+)%/g)];
    if (hits.length) {
      const gitPercent = Math.max(...hits.map(hit => Number(hit[1])));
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
          fail('TARGET_LOCKED', `Could not clear the partial download of ${dirName}; close any program using it and try again`);
        }
      }
    }
    if (!cloned) {
      fail('CLONE_FAILED', lastError ? firstLine(lastError.message) : 'clone failed');
    }

    report('deps', 55, true);
    const depsLog = line => {
      onLog(line);
      if (/^(Collecting|Downloading|Installing collected packages|Building wheel)/.test(String(line).trim())) {
        report('deps', percent + 2, true);
      }
    };
    const deps = await installDependencies({ dir: staging, pythonExe, settings, onLog: depsLog });
    if (fs.existsSync(target)) fail('ALREADY_EXISTS', `${dirName} is already installed`);
    // The clone may have come through an accelerator; keep origin canonical so
    // the mirror path never ends up in .git/config or in the UI.
    try {
      await run(gitExe, ['-C', staging, 'remote', 'set-url', 'origin', repo], { timeoutMs: 30000, onLog });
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

async function update({ comfyRoot, gitExe, pythonExe, settings, dirName, onLog = () => {} }) {
  if (!gitExe) fail('MISSING_GIT', 'Git is required to update extensions');
  const root = nodesDir(comfyRoot);
  const target = resolveNode(root, dirName);
  if (!fs.existsSync(path.join(target, '.git'))) fail('NOT_GIT', 'This extension is not a git repository');

  // `git status` also reports stale stat entries and untracked scratch files
  // (__pycache__, generated dirs). Neither can be damaged by a fast-forward, yet
  // both used to block every update, so only real edits against HEAD count now.
  try {
    await run(gitExe, ['-C', target, 'update-index', '--refresh'], { timeoutMs: 60000 });
  } catch (_error) {
    /* refresh is best effort */
  }

  const dirty = gitLines(await run(gitExe, ['-C', target, 'diff', 'HEAD', '--ignore-cr-at-eol', '--name-only'], { timeoutMs: 60000 }));
  if (dirty.length) {
    const sample = dirty.slice(0, 3).join(', ');
    fail('LOCAL_CHANGES', `${dirty.length} file(s) have local edits (${sample}${dirty.length > 3 ? ', …' : ''}). Commit or discard them before updating.`);
  }

  const before = await readGitInfo(target, gitExe);
  const branch = before && before.branch && before.branch !== 'HEAD' ? before.branch : '';

  // Fast-forward from the configured mirror when one is enabled; when it is
  // not, still fall back to it if the direct connection fails (GitHub is not
  // reachable from every network).
  // Try the user's mirror first, then the accelerators, then the origin.
  const repoUrl = readRemoteUrl(target);
  const pullFrom = async url => {
    if (url && branch) {
      await run(gitExe, ['-C', target, 'fetch', '--no-tags', url, branch], { timeoutMs: 600000, onLog });
      await run(gitExe, ['-C', target, 'merge', '--ff-only', 'FETCH_HEAD'], { timeoutMs: 300000, onLog });
      return;
    }
    await run(gitExe, ['-C', target, 'pull', '--ff-only'], { timeoutMs: 600000, onLog });
  };

  const candidates = branch ? cloneCandidates(repoUrl, settings) : [''];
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

  const after = await readGitInfo(target, gitExe);
  const changed = Boolean(before && after && before.hash !== after.hash);
  const deps = changed ? await installDependencies({ dir: target, pythonExe, settings, onLog }) : { installed: false };
  return {
    ok: true,
    dirName,
    changed,
    hash: after ? after.hash : '',
    dependenciesInstalled: deps.installed
  };
}

/**
 * Compare each node's local commit with the branch head advertised by its
 * remote. `ls-remote` only reads refs, so this stays cheap enough to run for
 * the whole list (a few hundred milliseconds per repository, six at a time).
 */
const updateCache = new Map();
const UPDATE_TTL = 10 * 60 * 1000;

async function remoteHead(gitExe, dir, branch, settings) {
  const ref = branch && branch !== 'HEAD' ? `refs/heads/${branch}` : 'HEAD';
  // GitHub is unreliable on some networks; the launcher already has a mirror
  // setting, so honour it here too instead of talking to origin directly.
  const mirrored = withMirror(readRemoteUrl(dir), settings);
  const target = mirrored || 'origin';
  const output = await run(gitExe, ['-C', dir, 'ls-remote', target, ref], { timeoutMs: 12000 });
  const line = (output || '').split(/\r?\n/).find(Boolean);
  if (!line) return '';
  return line.split(/\s+/)[0] || '';
}

async function checkUpdates({ comfyRoot, gitExe, items = [], settings }) {
  if (!gitExe) return { ok: false, code: 'MISSING_GIT', updates: {} };
  const root = nodesDir(comfyRoot);
  const targets = (Array.isArray(items) ? items : []).filter(item => item && item.isGit && item.dirName);

  const updates = {};
  await mapLimit(targets, 6, async item => {
    const key = `${item.dirName}|${item.hash || ''}`;
    const cached = updateCache.get(key);
    if (cached && Date.now() - cached.at < UPDATE_TTL) {
      updates[item.dirName] = cached.value;
      return;
    }
    let value = { status: 'unknown', remoteHash: '' };
    try {
      const dir = resolveNode(root, item.dirName);
      const head = await remoteHead(gitExe, dir, item.branch, settings);
      if (head) {
        value = head.startsWith(item.hash || '')
          ? { status: 'current', remoteHash: head }
          : { status: 'behind', remoteHash: head };
      }
    } catch (_error) {
      // Offline or a broken remote: keep the neutral state instead of claiming
      // the node is up to date.
      value = { status: 'unknown', remoteHash: '' };
    }
    updateCache.set(key, { at: Date.now(), value });
    updates[item.dirName] = value;
  });

  return { ok: true, updates };
}

function forgetUpdates() {
  updateCache.clear();
}

async function refs({ comfyRoot, gitExe, dirName }) {
  if (!gitExe) fail('MISSING_GIT', 'Git is required');
  const target = resolveNode(nodesDir(comfyRoot), dirName);
  if (!fs.existsSync(path.join(target, '.git'))) fail('NOT_GIT', 'This extension is not a git repository');
  const tags = (await run(gitExe, ['-C', target, 'tag', '--sort=-creatordate'], { timeoutMs: 60000 }))
    .split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 80);
  const current = await readGitInfo(target, gitExe);
  return { ok: true, tags, current: current ? current.branch : '' };
}

async function checkout({ comfyRoot, gitExe, pythonExe, settings, dirName, ref: targetRef, onLog = () => {} }) {
  if (!gitExe) fail('MISSING_GIT', 'Git is required');
  if (typeof targetRef !== 'string' || !targetRef.trim() || /[\s;|&]/.test(targetRef)) {
    fail('INVALID_REF', 'Invalid version reference');
  }
  const target = resolveNode(nodesDir(comfyRoot), dirName);
  await run(gitExe, ['-C', target, 'fetch', '--tags', '--quiet'], { timeoutMs: 600000, onLog });
  await run(gitExe, ['-C', target, 'checkout', targetRef.trim(), '--quiet'], { timeoutMs: 300000, onLog });
  const deps = await installDependencies({ dir: target, pythonExe, settings, onLog });
  return { ok: true, dirName, ref: targetRef.trim(), dependenciesInstalled: deps.installed };
}

async function searchRegistry({ query = '', page = 1 } = {}) {
  const q = String(query || '').trim();
  const limit = 30;
  const url = q
    ? `${REGISTRY_BASE}/nodes/search?search=${encodeURIComponent(q)}&limit=${limit}&page=${page}`
    : `${REGISTRY_BASE}/nodes?limit=${limit}&page=${page}`;
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'WOSAI-Launcher' },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) fail('REGISTRY_FAILED', `Registry responded with ${response.status}`);
  const payload = await response.json();
  const nodes = Array.isArray(payload.nodes) ? payload.nodes : [];
  return {
    ok: true,
    total: Number(payload.total) || nodes.length,
    totalPages: Number(payload.totalPages) || 1,
    page: Number(payload.page) || page,
    items: nodes.map(node => ({
      id: node.id,
      name: node.name || node.id,
      description: node.description || '',
      repository: (node.repository || '').replace(/\.git$/, ''),
      version: node.latest_version ? node.latest_version.version : '',
      downloads: Number(node.downloads) || 0,
      stars: Number(node.github_stars) || 0
    }))
  };
}

// ── Requirements health (P3) ────────────────────────────────────────────────

const SKIP_REQUIREMENT = /^(-r|--requirement|-c|--constraint|-e|--editable|--index-url|--extra-index-url|--find-links|--trusted-host|--no-binary|--only-binary)\b/i;

function normalizePackageName(name) {
  return String(name || '').trim().toLowerCase().replace(/[-_.]+/g, '-');
}

/** Turn a requirements.txt into `{ name, spec }` pairs; direct URLs and options are skipped. */
function parseRequirements(text) {
  const entries = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    let line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (SKIP_REQUIREMENT.test(line)) continue;
    line = line.split(' #')[0].split('\t#')[0].trim();
    if (!line) continue;

    // `name @ https://…` keeps the name, drops the URL (pip needs the URL, we only compare).
    if (line.includes(' @ ')) {
      const name = line.split(' @ ')[0].trim();
      if (name) entries.push({ name, spec: '' });
      continue;
    }
    if (line.includes('://')) continue;

    // Environment markers are irrelevant for "is it installed".
    line = line.split(';')[0].trim();
    const match = line.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?(.*)$/);
    if (!match) continue;
    const name = match[1];
    const spec = `${name}${match[3] || ''}`.trim();
    entries.push({ name, spec });
  }
  return entries;
}

/**
 * Compare every node's requirements.txt with the installed distribution names.
 * Name-based only: version constraints are reported but not resolved.
 */
async function checkRequirements({ comfyRoot, installedNames = [] }) {
  const root = nodesDir(comfyRoot);
  if (!fs.existsSync(root)) return { ok: false, code: 'NO_CUSTOM_NODES_DIR', nodes: [] };

  const installed = new Set((installedNames || []).map(normalizePackageName));
  const entries = (await fs.promises.readdir(root, { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== TRASH_DIR);

  const nodes = [];
  for (const entry of entries) {
    const requirements = path.join(root, entry.name, 'requirements.txt');
    if (!fs.existsSync(requirements)) continue;
    let text = '';
    try {
      text = await fs.promises.readFile(requirements, 'utf8');
    } catch (_error) {
      continue;
    }
    const required = parseRequirements(text);
    if (!required.length) continue;

    const missing = [];
    const seen = new Set();
    for (const item of required) {
      const key = normalizePackageName(item.name);
      if (!key || seen.has(key) || installed.has(key)) continue;
      seen.add(key);
      missing.push(item);
    }
    if (missing.length) {
      const name = entry.name.endsWith(DISABLED_SUFFIX) ? entry.name.slice(0, -DISABLED_SUFFIX.length) : entry.name;
      nodes.push({ name, dirName: entry.name, required: required.length, missing });
    }
  }

  nodes.sort((a, b) => b.missing.length - a.missing.length || a.name.localeCompare(b.name));
  const unique = new Map();
  for (const node of nodes) {
    for (const item of node.missing) unique.set(normalizePackageName(item.name), item.spec || item.name);
  }
  return {
    ok: true,
    nodes,
    checked: entries.length,
    missingNodes: nodes.length,
    uniqueSpecs: [...unique.values()]
  };
}

module.exports = {
  nodesDir,
  list,
  setEnabled,
  uninstall,
  install,
  update,
  checkUpdates,
  forgetUpdates,
  refs,
  checkout,
  searchRegistry,
  installDependencies,
  parseRequirements,
  checkRequirements
};

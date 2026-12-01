'use strict';

/**
 * Custom node (extension) management.
 *
 * ComfyUI loads everything inside `ComfyUI/custom_nodes`. A directory whose
 * name ends with `.disabled` is skipped by ComfyUI, which is how extensions are
 * switched off without losing the files.
 *
 * Uninstall moves the directory into `custom_nodes/.vlauncher-trash` instead of
 * deleting it, so a wrong click can always be recovered.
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

function run(exe, args, { cwd, timeoutMs = 120000, onLog = () => {} } = {}) {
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
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    for (const stream of [child.stdout, child.stderr]) {
      const decoder = createLineDecoder();
      const append = line => {
        output = (output + line + '\n').slice(-65536);
        onLog(line);
      };
      stream.on('data', data => decoder.push(data).forEach(append));
      stream.on('end', () => decoder.flush().forEach(append));
    }
    child.on('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0 && !timedOut) {
        resolve(output);
        return;
      }
      const reason = timedOut ? 'PROCESS_TIMEOUT' : `PROCESS_FAILED_${code}`;
      const error = new Error((output || '').trim() || reason);
      error.code = reason;
      reject(error);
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
  const root = nodesDir(comfyRoot);
  const current = resolveNode(root, dirName);
  const trash = path.join(root, TRASH_DIR);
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

async function clone(gitExe, url, target, onLog) {
  await run(gitExe, ['clone', '--depth', '1', url, target], { timeoutMs: 600000, onLog });
}

async function install({ comfyRoot, gitExe, pythonExe, settings, url, onLog = () => {} }) {
  if (!gitExe) fail('MISSING_GIT', 'Git is required to install extensions');
  const repo = normalizeRepoUrl(url);
  const dirName = dirNameFromUrl(repo);
  const root = nodesDir(comfyRoot);
  fs.mkdirSync(root, { recursive: true });
  const target = path.join(root, dirName);
  if (fs.existsSync(target)) fail('ALREADY_EXISTS', `${dirName} is already installed`);

  const mirrored = withMirror(repo, settings);
  if (mirrored) {
    onLog(`[Extensions] Cloning via mirror: ${mirrored}`);
    try {
      await clone(gitExe, mirrored, target, onLog);
    } catch (error) {
      // A broken mirror must not block the install; retry against the source.
      onLog(`[Extensions] Mirror failed (${error.message.split('\n')[0]}), retrying directly`);
      if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
      await clone(gitExe, repo, target, onLog);
    }
  } else {
    onLog(`[Extensions] Cloning: ${repo}`);
    await clone(gitExe, repo, target, onLog);
  }

  const deps = await installDependencies({ dir: target, pythonExe, settings, onLog });
  return { ok: true, name: dirName, dirName, dependenciesInstalled: deps.installed };
}

async function update({ comfyRoot, gitExe, pythonExe, settings, dirName, onLog = () => {} }) {
  if (!gitExe) fail('MISSING_GIT', 'Git is required to update extensions');
  const root = nodesDir(comfyRoot);
  const target = resolveNode(root, dirName);
  if (!fs.existsSync(path.join(target, '.git'))) fail('NOT_GIT', 'This extension is not a git repository');

  const dirty = (await run(gitExe, ['-C', target, 'status', '--porcelain'], { timeoutMs: 60000 }))
    .split(/\r?\n/).filter(Boolean);
  if (dirty.length) {
    fail('LOCAL_CHANGES', `Local changes found in ${dirty.length} file(s). Commit or discard them before updating.`);
  }

  const before = await readGitInfo(target, gitExe);
  await run(gitExe, ['-C', target, 'pull', '--ff-only'], { timeoutMs: 600000, onLog });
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
    headers: { Accept: 'application/json', 'User-Agent': 'VLauncher' },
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

module.exports = {
  nodesDir,
  list,
  setEnabled,
  uninstall,
  install,
  update,
  refs,
  checkout,
  searchRegistry,
  installDependencies
};

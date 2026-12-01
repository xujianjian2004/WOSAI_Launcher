import { VersionInfo, AppSettings } from '../types';

const GITHUB_REPO = 'comfyanonymous/ComfyUI';
const BASE_URL = `https://api.github.com/repos/${GITHUB_REPO}`;

// Fallback settings for demo mode / callers that do not have a settings object.
const emptySettings: AppSettings = {
  comfyDir: '',
  pythonPath: '',
  gitPath: '',
  customArgs: '',
  useGitHubProxy: false,
  psPluginPath: '',
  useGithubMirror: false,
  githubMirrorUrl: '',
  usePypiMirror: false,
  pypiMirrorUrl: '',
  useHfMirror: false,
  hfMirrorUrl: ''
};

export interface RepoInfo {
  url: string;
  branch: string;
  isGitHub: boolean;
  cacheKey: string;
}

const CACHE_KEY_PREFIX = 'comfyui_versions_';
const CACHE_KEY_TIMESTAMP = 'comfyui_versions_timestamp';

interface CacheData {
  stable: VersionInfo[];
  dev: VersionInfo[];
  timestamp: number;
}

function safeKey(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
}

function getAllCache(sourceKey: string): CacheData | null {
  try {
    const prefix = `${CACHE_KEY_PREFIX}${sourceKey}_`;
    const stable = localStorage.getItem(prefix + 'stable');
    const dev = localStorage.getItem(prefix + 'dev');
    const timestamp = localStorage.getItem(prefix + 'timestamp');
    if (stable && dev && timestamp) {
      return { stable: JSON.parse(stable), dev: JSON.parse(dev), timestamp: parseInt(timestamp) };
    }
  } catch (error) {
    console.error('[Cache] Read error:', error);
  }
  return null;
}

function setAllCache(sourceKey: string, stable: VersionInfo[], dev: VersionInfo[]): void {
  try {
    const prefix = `${CACHE_KEY_PREFIX}${sourceKey}_`;
    localStorage.setItem(prefix + 'stable', JSON.stringify(stable));
    localStorage.setItem(prefix + 'dev', JSON.stringify(dev));
    localStorage.setItem(prefix + 'timestamp', Date.now().toString());
  } catch (error) {
    console.error('[Cache] Write error:', error);
  }
}

function clearAllCache(sourceKey: string): void {
  try {
    const prefix = `${CACHE_KEY_PREFIX}${sourceKey}_`;
    localStorage.removeItem(prefix + 'stable');
    localStorage.removeItem(prefix + 'dev');
    localStorage.removeItem(prefix + 'timestamp');
  } catch (error) {
    console.error('[Cache] Clear error:', error);
  }
}

function formatGitDate(gitDate: string): string {
  if (!gitDate) return '';
  try {
    return new Date(gitDate.trim()).toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-');
  } catch (_error) {
    return gitDate;
  }
}

async function git(command: string, settings: AppSettings): Promise<string> {
  if (!window.electronAPI) throw new Error('Electron API unavailable');
  return await window.electronAPI.gitCommand(command, settings);
}

/**
 * Fetch the remote once and share the result between callers.
 *
 * The stable list and the dev list are built in parallel; without this guard
 * each one issued its own `git fetch origin --tags`, which doubled the wait
 * (~30s on mirrors) and could contend on the git index lock.
 */
let lastFetch: { at: number, promise: Promise<void> } | null = null;
const FETCH_TTL_MS = 15000;

function fetchRemoteOnce(settings: AppSettings): Promise<void> {
  const now = Date.now();
  if (lastFetch && now - lastFetch.at < FETCH_TTL_MS) return lastFetch.promise;

  const promise = (async () => {
    try {
      let isShallow = false;
      try {
        isShallow = (await git('rev-parse --is-shallow-repository', settings)).trim() === 'true';
      } catch (_error) { /* older git may not support this flag */ }
      await git(isShallow ? 'fetch origin --unshallow --tags' : 'fetch origin --tags', settings);
    } catch (error) {
      console.warn('[fetchRemoteOnce] fetch failed, using local history:', error);
    }
  })();

  lastFetch = { at: now, promise };
  return promise;
}

/**
 * Read the actual Git remote and branch of this ComfyUI checkout.
 *
 * ComfyUI Desktop installs often use a mirror (for example gitcode.com),
 * whose commit hashes do not exist in the GitHub API. Version lists must be
 * built from the local repository in that case, otherwise switching to a
 * GitHub hash fails with "pathspec did not match any file(s) known to git".
 */
export async function getRepoInfo(settings?: AppSettings): Promise<RepoInfo> {
  const effective = settings || emptySettings;
  let url = '';
  let branch = '';
  if (window.electronAPI) {
    try { url = (await git('remote get-url origin', effective)).trim(); } catch (error) { console.warn('[RepoInfo] remote lookup failed:', error); }
    try { branch = (await git('rev-parse --abbrev-ref HEAD', effective)).trim(); } catch (error) { console.warn('[RepoInfo] branch lookup failed:', error); }
  }
  const isGitHub = /github\.com[:/]comfyanonymous\/ComfyUI(?:\.git)?$/i.test(url);
  return { url, branch, isGitHub, cacheKey: safeKey(isGitHub ? GITHUB_REPO : (url || 'local')) };
}

/** Build a web link for a commit on the checkout's actual remote. */
export function commitUrl(info: RepoInfo | null, fullId: string): string {
  const base = info?.url
    ? info.url.replace(/\.git$/, '').replace(/\/$/, '')
    : `https://github.com/${GITHUB_REPO}`;
  return `${base}/commit/${fullId}`;
}

// Fetch all versions (both stable and dev) at once.
export async function fetchAllVersions(
  forceRefresh = false,
  settings?: AppSettings
): Promise<{ stable: VersionInfo[], dev: VersionInfo[] }> {
  const effective = settings || emptySettings;
  const info = await getRepoInfo(effective);
  console.log(`[fetchAllVersions] remote=${info.url || '(unknown)'} github=${info.isGitHub} forceRefresh=${forceRefresh}`);

  if (!forceRefresh) {
    const cached = getAllCache(info.cacheKey);
    if (cached && cached.stable.length > 0 && cached.dev.length > 0) {
      console.log(`[fetchAllVersions] Using cache for ${info.cacheKey}`);
      return { stable: cached.stable, dev: cached.dev };
    }
  } else {
    clearAllCache(info.cacheKey);
  }

  const [stable, dev] = info.isGitHub
    ? await Promise.all([fetchStableFromGitHub(), fetchDevFromLocal(effective, true)])
    : await Promise.all([fetchStableFromLocalTags(effective), fetchDevFromLocal(effective, false)]);

  if (stable.length > 0 && dev.length > 0) setAllCache(info.cacheKey, stable, dev);
  return { stable, dev };
}

export const fetchVersions = async (
  type: 'stable' | 'dev',
  forceRefresh = false,
  settings?: AppSettings
): Promise<VersionInfo[]> => {
  const result = await fetchAllVersions(forceRefresh, settings);
  return type === 'stable' ? result.stable : result.dev;
};

/** Stable releases from GitHub API (only valid for a GitHub-hosted origin). */
async function fetchStableFromGitHub(): Promise<VersionInfo[]> {
  console.log('[fetchStableFromGitHub] Fetching releases from GitHub API...');
  try {
    const headers = { 'Accept': 'application/vnd.github.v3+json', 'User-Agent': 'ComfyUI-Launcher' };
    const releasesResponse = await fetch(`${BASE_URL}/releases?per_page=100`, { headers });
    if (!releasesResponse.ok) throw new Error(`Releases API ${releasesResponse.status}`);
    const releases = await releasesResponse.json();

    const tagsResponse = await fetch(`${BASE_URL}/tags?per_page=100`, { headers });
    const tags = tagsResponse.ok ? await tagsResponse.json() : [];
    const tagMap = new Map<string, string>();
    tags.forEach((tag: any) => tagMap.set(tag.name, tag.commit.sha));

    return releases.map((release: any) => {
      const tagName = release.tag_name;
      const commitSha = tagMap.get(tagName) || release.target_commitish;
      return {
        id: commitSha ? commitSha.substring(0, 7) : tagName,
        fullId: commitSha || tagName,
        message: release.name || tagName,
        date: new Date(release.published_at).toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-'),
        type: 'stable' as const
      };
    });
  } catch (error) {
    console.error('[fetchStableFromGitHub] Error:', error);
    return [{
      id: 'Error', fullId: '',
      message: `Failed to fetch stable versions: ${error instanceof Error ? error.message : 'Unknown'}`,
      date: new Date().toLocaleTimeString(), type: 'stable'
    }];
  }
}

/** Stable releases from tags that actually exist in this checkout. */
async function fetchStableFromLocalTags(settings: AppSettings): Promise<VersionInfo[]> {
  console.log('[fetchStableFromLocalTags] Reading local tags...');
  try {
    await fetchRemoteOnce(settings);
    const output = await git(
      'for-each-ref --sort=-creatordate --format=%(refname:short)|%(objectname)|%(*objectname)|%(creatordate:short) refs/tags',
      settings
    );
    const versions: VersionInfo[] = [];
    for (const line of output.trim().split('\n')) {
      if (!line.includes('|')) continue;
      const [tag, objectName, dereferenced, date] = line.split('|');
      const commit = (dereferenced || objectName || '').trim();
      if (!/^[0-9a-f]{40}$/i.test(commit)) continue;
      versions.push({
        id: commit.substring(0, 7),
        fullId: commit,
        message: tag.trim(),
        date: formatGitDate((date || '').trim()),
        type: 'stable'
      });
    }
    console.log(`[fetchStableFromLocalTags] Parsed ${versions.length} tags`);
    return versions;
  } catch (error) {
    console.error('[fetchStableFromLocalTags] Error:', error);
    return [{
      id: 'Error', fullId: '',
      message: `Failed to read local tags: ${error instanceof Error ? error.message : 'Unknown'}`,
      date: new Date().toLocaleTimeString(), type: 'stable'
    }];
  }
}

/** Dev commits from the local repository (always the source of truth). */
async function fetchDevFromLocal(settings: AppSettings, allowApiFallback: boolean): Promise<VersionInfo[]> {
  console.log('[fetchDevFromLocal] Reading local git history...');
  if (!window.electronAPI) {
    return allowApiFallback ? fetchDevFromGitHub() : [];
  }

  try {
    await fetchRemoteOnce(settings);

    let branch = '';
    try { branch = (await git('rev-parse --abbrev-ref HEAD', settings)).trim(); } catch (_error) { /* ignore */ }

    const refs = [
      branch && branch !== 'HEAD' ? branch : '',
      branch && branch !== 'HEAD' ? `origin/${branch}` : '',
      'origin/master', 'origin/main', 'HEAD'
    ].filter(Boolean);

    let logOutput = '';
    for (const ref of refs) {
      try {
        logOutput = await git(`log ${ref} --format=%H|%s|%ci`, settings);
        if (logOutput && logOutput.trim()) break;
      } catch (error) {
        console.warn(`[fetchDevFromLocal] git log ${ref} failed:`, error);
      }
    }

    if (!logOutput.trim()) {
      console.warn('[fetchDevFromLocal] No local history found');
      return allowApiFallback ? fetchDevFromGitHub() : [];
    }

    const versions: VersionInfo[] = [];
    for (const line of logOutput.trim().split('\n')) {
      if (!line.includes('|')) continue;
      const parts = line.split('|');
      const fullId = (parts[0] || '').trim();
      const message = (parts[1] || '').trim();
      const date = (parts.slice(2).join('|') || '').trim();
      if (/^[0-9a-f]{40}$/i.test(fullId)) {
        versions.push({ id: fullId.substring(0, 7), fullId, message, date: formatGitDate(date), type: 'dev' });
      }
    }
    console.log(`[fetchDevFromLocal] Parsed ${versions.length} commits`);
    return versions;
  } catch (error) {
    console.error('[fetchDevFromLocal] Error:', error);
    return allowApiFallback ? fetchDevFromGitHub() : [];
  }
}

/** Dev commits from GitHub API, only used as a fallback for GitHub origins. */
async function fetchDevFromGitHub(): Promise<VersionInfo[]> {
  console.log('[fetchDevFromGitHub] Fetching commits from GitHub API...');
  try {
    const allCommits: any[] = [];
    for (let page = 1; page <= 5; page++) {
      const response = await fetch(`${BASE_URL}/commits?per_page=100&page=${page}`, {
        headers: { 'Accept': 'application/vnd.github.v3+json', 'User-Agent': 'ComfyUI-Launcher' }
      });
      if (!response.ok) { if (page === 1) throw new Error(`Commits API ${response.status}`); break; }
      const data = await response.json();
      if (data.length === 0) break;
      allCommits.push(...data);
    }
    return allCommits.map((item: any) => ({
      id: item.sha.substring(0, 7),
      fullId: item.sha,
      message: item.commit.message.split('\n')[0],
      date: new Date(item.commit.author.date).toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-'),
      type: 'dev' as const
    }));
  } catch (error) {
    console.error('[fetchDevFromGitHub] Error:', error);
    return [{
      id: 'Error', fullId: '',
      message: `Failed to fetch dev versions: ${error instanceof Error ? error.message : 'Unknown'}`,
      date: new Date().toLocaleTimeString(), type: 'dev'
    }];
  }
}

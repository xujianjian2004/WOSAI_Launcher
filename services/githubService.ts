import type { VersionInfo, AppSettings } from '../types.ts';

const GITHUB_REPO = 'comfyanonymous/ComfyUI';
const BASE_URL = `https://api.github.com/repos/${GITHUB_REPO}`;

// Fallback settings for demo mode / callers that do not have a settings object.
const emptySettings: AppSettings = {
    comfyDir: '',
    pythonPath: '',
    gitPath: '',
    customArgs: '',
    useGitHubProxy: false,
    wosaiPluginPath: '',
    useGithubMirror: false,
    githubMirrorUrl: '',
    githubToken: '',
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

interface CacheData {
    stable: VersionInfo[];
    dev: VersionInfo[];
    timestamp: number;
}

/** Minimal shapes of the GitHub API fields consumed by this module. */
interface GitHubTag {
    name: string;
    commit?: { sha?: string };
}
interface GitHubRelease {
    tag_name: string;
    target_commitish?: string;
    name?: string;
    published_at?: string;
    body?: string;
}
interface GitHubCommit {
    sha: string;
    commit: { message: string; author: { date: string } };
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
            const parsedStable = JSON.parse(stable);
            const parsedDev = JSON.parse(dev);
            // Only trust entries that are still arrays of objects with an id; a
            // hand-edited/corrupt localStorage value must not crash the table.
            const ok = (a: unknown): a is VersionInfo[] =>
                Array.isArray(a) &&
                a.every((x) => x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string');
            if (ok(parsedStable) && ok(parsedDev)) {
                return { stable: parsedStable, dev: parsedDev, timestamp: parseInt(timestamp) };
            }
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

const defaultGit = async (command: string, settings: AppSettings): Promise<string> => {
    if (!window.electronAPI) throw new Error('Electron API unavailable');
    return await window.electronAPI.gitCommand(command, settings);
};

/** Bound every renderer GitHub request so a stalled network cannot leave a page loading forever. */
async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 15000): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...init, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

/** GitHub API headers; a configured token lifts the anonymous rate limit. */
function githubHeaders(settings: AppSettings): Record<string, string> {
    const headers: Record<string, string> = {
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'ComfyUI-Launcher'
    };
    const token = (settings.githubToken || '').trim();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return headers;
}

/** Rate-limit-aware failure text (Astral-style guidance). */
function githubStatusError(status: number, settings: AppSettings): string {
    if (status === 403 || status === 429) {
        return (settings.githubToken || '').trim()
            ? 'GitHub API 限流或拒绝访问（403/429），检查 Token 是否有效'
            : 'GitHub 匿名请求已达限额，约 1 小时后重试，或在「设置 · 网络」配置 Token';
    }
    return `GitHub API ${status}`;
}

let git: (command: string, settings: AppSettings) => Promise<string> = defaultGit;

let lastFetch: { at: number; promise: Promise<void> } | null = null;

/** Test seam: lets unit tests swap the git transport without a DOM. */
export const __setGitRunner = (
    runner: ((command: string, settings: AppSettings) => Promise<string>) | null
) => {
    git = runner || defaultGit;
    lastFetch = null;
};

/**
 * Fetch the remote once and share the result between callers.
 *
 * The stable list and the dev list are built in parallel; without this guard
 * each one issued its own fetch, which doubled the wait (~30s on mirrors) and
 * could contend on the git index lock.
 *
 * Branch refspec is spelled out explicitly: checkouts cloned from a single tag
 * (or whose origin refspec was narrowed that way) carry no branch mapping, so
 * `fetch --all --tags` only moves tags and `origin/master` stays frozen at the
 * installed release — hiding every new dev commit from the version list.
 */
const FETCH_TTL_MS = 15000;
const ORIGIN_BRANCH_REFSPEC = '+refs/heads/master:refs/remotes/origin/master';

/** True when origin's configured refspec maps at least one branch. */
async function originTracksBranches(settings: AppSettings): Promise<boolean> {
    try {
        const specs = await git('config --get-all remote.origin.fetch', settings);
        return String(specs || '')
            .split(/\r?\n/)
            .some((line) => line.includes('refs/heads/'));
    } catch (_error) {
        // Missing key or unreadable config: fall back to the explicit refspec.
        return false;
    }
}

function fetchRemoteOnce(settings: AppSettings): Promise<void> {
    const now = Date.now();
    if (lastFetch && now - lastFetch.at < FETCH_TTL_MS) return lastFetch.promise;

    const promise = (async () => {
        try {
            let isShallow = false;
            try {
                isShallow = (await git('rev-parse --is-shallow-repository', settings)).trim() === 'true';
            } catch (_error) {
                /* older git may not support this flag */
            }
            const tracksBranches = await originTracksBranches(settings);
            const command = tracksBranches
                ? isShallow
                    ? 'fetch --all --unshallow --tags'
                    : 'fetch --all --tags'
                : isShallow
                  ? `fetch origin --unshallow --tags ${ORIGIN_BRANCH_REFSPEC}`
                  : `fetch origin --tags ${ORIGIN_BRANCH_REFSPEC}`;
            await git(command, settings);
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
        try {
            url = (await git('remote get-url origin', effective)).trim();
        } catch (error) {
            console.warn('[RepoInfo] remote lookup failed:', error);
        }
        try {
            branch = (await git('rev-parse --abbrev-ref HEAD', effective)).trim();
        } catch (error) {
            console.warn('[RepoInfo] branch lookup failed:', error);
        }
    }
    const isGitHub = /github\.com[:/]comfyanonymous\/ComfyUI(?:\.git)?$/i.test(url);
    return { url, branch, isGitHub, cacheKey: safeKey(isGitHub ? GITHUB_REPO : url || 'local') };
}

/** Build a web link for a commit on the checkout's actual remote. */
export function commitUrl(info: RepoInfo | null, fullId: string): string {
    // The remote URL is read from `git remote get-url` and could be a non-http
    // scheme (a malicious or unusual origin). Only use it as a link base when it
    // is a real http(s) URL; otherwise fall back to the canonical GitHub repo so
    // the anchor can never carry a javascript:/data: payload.
    let base = '';
    try {
        const u = new URL((info?.url || '').replace(/\.git$/, '').replace(/\/$/, ''));
        if (u.protocol === 'http:' || u.protocol === 'https:') base = u.toString().replace(/\/$/, '');
    } catch (_error) {
        /* not a valid absolute URL */
    }
    if (!base) base = `https://github.com/${GITHUB_REPO}`;
    return `${base}/commit/${encodeURIComponent(fullId)}`;
}

/**
 * Which version list the current checkout belongs to: a commit that carries a
 * release tag is a stable version, anything else is a development commit.
 * `describe --tags --exact-match` answers this offline, for GitHub origins and
 * mirror tags alike. Failures (no git, no repo) return undefined so callers can
 * fall back to the default tab instead of guessing.
 */
export async function detectKernelChannel(settings: AppSettings): Promise<'stable' | 'dev' | undefined> {
    try {
        await git('describe --tags --exact-match HEAD', settings);
        return 'stable';
    } catch (_error) {
        // exit 128 simply means HEAD is not exactly on a tag.
    }
    try {
        await git('rev-parse HEAD', settings);
        return 'dev';
    } catch (_error) {
        return undefined;
    }
}

// Fetch all versions (both stable and dev) at once.
export async function fetchAllVersions(
    forceRefresh = false,
    settings?: AppSettings
): Promise<{ stable: VersionInfo[]; dev: VersionInfo[] }> {
    const effective = settings || emptySettings;
    const info = await getRepoInfo(effective);

    if (!forceRefresh) {
        const cached = getAllCache(info.cacheKey);
        if (cached && cached.stable.length > 0 && cached.dev.length > 0) {
            return { stable: cached.stable, dev: cached.dev };
        }
    } else {
        clearAllCache(info.cacheKey);
    }

    const [stable, dev] = info.isGitHub
        ? await Promise.all([fetchStableFromGitHub(effective), fetchDevFromLocal(effective, true)])
        : await Promise.all([fetchStableFromLocalTags(effective), fetchDevFromLocal(effective, false)]);

    // Never cache a list whose only row is the `id:'Error'` placeholder: it would
    // make the next mount flash a bogus error before a real fetch.
    const usable = (list: VersionInfo[]) => list.length > 0 && list[0].id !== 'Error';
    if (usable(stable) && usable(dev)) setAllCache(info.cacheKey, stable, dev);
    return { stable, dev };
}

/** Stable releases from GitHub API (only valid for a GitHub-hosted origin). */
async function fetchStableFromGitHub(settings: AppSettings): Promise<VersionInfo[]> {
    try {
        const headers = githubHeaders(settings);
        const releasesResponse = await fetchWithTimeout(`${BASE_URL}/releases?per_page=100`, { headers });
        if (!releasesResponse.ok) throw new Error(githubStatusError(releasesResponse.status, settings));
        const releases = await releasesResponse.json();
        if (!Array.isArray(releases)) throw new Error('GitHub API 返回格式异常');

        const tagsResponse = await fetchWithTimeout(`${BASE_URL}/tags?per_page=100`, { headers });
        const tags = tagsResponse.ok ? await tagsResponse.json() : [];
        const tagMap = new Map<string, string>();
        (Array.isArray(tags) ? tags : []).forEach((tag: GitHubTag) =>
            tagMap.set(tag.name, tag.commit?.sha || '')
        );

        return (releases as GitHubRelease[]).map((release) => {
            const tagName = release.tag_name;
            const commitSha = tagMap.get(tagName) || release.target_commitish;
            const when = release.published_at ? new Date(release.published_at) : null;
            return {
                id: commitSha ? commitSha.substring(0, 7) : tagName,
                fullId: commitSha || tagName,
                message: release.name || tagName,
                date:
                    when && !Number.isNaN(when.getTime())
                        ? when.toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-')
                        : '',
                type: 'stable' as const
            };
        });
    } catch (error) {
        console.error('[fetchStableFromGitHub] Error:', error);
        // The API can be unreachable *or rate-limited* (403) — a shared v2rayN /
        // Clash node exhausts the anonymous 60/h quota quickly. git itself is not
        // subject to API limits and fetchRemoteOnce mirrors the tags locally, so
        // degrade to the local tag list before surfacing an error.
        const local = await fetchStableFromLocalTags(settings);
        if (local.length > 0 && local[0].id !== 'Error') return local;
        return [
            {
                id: 'Error',
                fullId: '',
                message: error instanceof Error ? error.message : String(error),
                date: new Date().toLocaleTimeString(),
                type: 'stable'
            }
        ];
    }
}

/** Stable releases from tags that actually exist in this checkout. */
async function fetchStableFromLocalTags(settings: AppSettings): Promise<VersionInfo[]> {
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
        return versions;
    } catch (error) {
        console.error('[fetchStableFromLocalTags] Error:', error);
        return [
            {
                id: 'Error',
                fullId: '',
                message: error instanceof Error ? error.message : String(error),
                date: new Date().toLocaleTimeString(),
                type: 'stable'
            }
        ];
    }
}

/** Dev commits from the local repository (always the source of truth). */
async function fetchDevFromLocal(settings: AppSettings, allowApiFallback: boolean): Promise<VersionInfo[]> {
    if (!window.electronAPI) {
        return allowApiFallback ? fetchDevFromGitHub(settings) : [];
    }

    try {
        await fetchRemoteOnce(settings);

        let branch = '';
        try {
            branch = (await git('rev-parse --abbrev-ref HEAD', settings)).trim();
        } catch (_error) {
            /* ignore */
        }

        // Prefer the UNION of the local branch and its remote-tracking ref:
        // `git fetch` only moves origin/<branch>, so logging the local branch alone
        // hides every freshly fetched upstream commit (the list stopped at the
        // checked-out tip). A multi-tip log merges both histories, deduplicated and
        // date-ordered, so upstream commits appear while local-only commits stay.
        const refs = [
            branch && branch !== 'HEAD' ? `origin/${branch} ${branch}` : '',
            'origin/master',
            'origin/main',
            branch && branch !== 'HEAD' ? branch : '',
            'HEAD'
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
            return allowApiFallback ? fetchDevFromGitHub(settings) : [];
        }

        const versions: VersionInfo[] = [];
        for (const line of logOutput.trim().split('\n')) {
            if (!line.includes('|')) continue;
            const parts = line.split('|');
            const fullId = (parts[0] || '').trim();
            const message = (parts[1] || '').trim();
            const date = (parts.slice(2).join('|') || '').trim();
            if (/^[0-9a-f]{40}$/i.test(fullId)) {
                versions.push({
                    id: fullId.substring(0, 7),
                    fullId,
                    message,
                    date: formatGitDate(date),
                    type: 'dev'
                });
            }
        }
        return versions;
    } catch (error) {
        console.error('[fetchDevFromLocal] Error:', error);
        return allowApiFallback ? fetchDevFromGitHub(settings) : [];
    }
}

/** Dev commits from GitHub API, only used as a fallback for GitHub origins. */
async function fetchDevFromGitHub(settings: AppSettings): Promise<VersionInfo[]> {
    try {
        const allCommits: GitHubCommit[] = [];
        for (let page = 1; page <= 5; page++) {
            const response = await fetchWithTimeout(`${BASE_URL}/commits?per_page=100&page=${page}`, {
                headers: githubHeaders(settings)
            });
            if (!response.ok) {
                if (page === 1) throw new Error(githubStatusError(response.status, settings));
                break;
            }
            const data = await response.json();
            if (data.length === 0) break;
            allCommits.push(...data);
        }
        return allCommits.map((item) => ({
            id: item.sha.substring(0, 7),
            fullId: item.sha,
            message: item.commit.message.split('\n')[0],
            date: new Date(item.commit.author.date)
                .toLocaleString('zh-CN', { hour12: false })
                .replace(/\//g, '-'),
            type: 'dev' as const
        }));
    } catch (error) {
        console.error('[fetchDevFromGitHub] Error:', error);
        return [
            {
                id: 'Error',
                fullId: '',
                message: error instanceof Error ? error.message : String(error),
                date: new Date().toLocaleTimeString(),
                type: 'dev'
            }
        ];
    }
}

/**
 * Exported for the settings UI: one cheap probe against api.github.com.
 * Returns structured data only — the caller composes the localized message.
 */
export async function testGitHubToken(
    token: string
): Promise<{ ok: boolean; configured: boolean; limit?: number; error?: string }> {
    const trimmed = (token || '').trim();
    try {
        const response = await fetchWithTimeout('https://api.github.com/rate_limit', {
            headers: {
                Accept: 'application/vnd.github+json',
                'User-Agent': 'ComfyUI-Launcher',
                ...(trimmed ? { Authorization: `Bearer ${trimmed}` } : {})
            }
        });
        if (!response.ok)
            return { ok: false, configured: Boolean(trimmed), error: `GitHub API ${response.status}` };
        const data = await response.json();
        const limit = Number(data?.resources?.core?.limit) || 0;
        if (!trimmed) return { ok: true, configured: false, limit };
        return { ok: limit >= 5000, configured: true, limit };
    } catch (error) {
        return {
            ok: false,
            configured: Boolean(trimmed),
            error: error instanceof Error ? error.message : 'Unknown'
        };
    }
}

/**
 * GitHub repository metadata mirror (P1-6, the ST-Launcher stars/last_update
 * roster). The plugin list's 更新日期 column and the 最新/游离 badges are
 * driven by upstream repo facts (pushed_at, stars, 404) instead of only the
 * local checkout date.
 *
 * Everything lives in the renderer on purpose: Chromium's fetch follows the
 * configured forward proxy, and the same GitHub token as githubService lifts
 * the rate limit. The mirror is persisted in localStorage so the list renders
 * instantly offline and refreshes lazily in the background.
 */
import type { AppSettings } from '../types';

export interface RepoMeta {
    stars: number;
    /** ISO date of the upstream default-branch push. */
    pushedAt: string;
    archived: boolean;
    /** The GitHub repo no longer exists (or is private to this token). */
    notFound: boolean;
    fetchedAt: number;
}

const STORE_KEY = 'launcher_repo_meta';
const FRESH_MS = 24 * 60 * 60 * 1000; // normal entry TTL
const DEAD_MS = 72 * 60 * 60 * 1000; // 404 entries retry rarely
const CYCLE_CAP = 30; // API budget per session
const FRESH_UPSTREAM_MS = 30 * 24 * 60 * 60 * 1000; // 最新 window

/** https / ssh / git@ remote URL → 'owner/name' ('' when it is not GitHub). */
export function parseRepoSlug(remote: string): string {
    const url = String(remote || '')
        .trim()
        .replace(/\.git$/, '');
    let m = url.match(/^https?:\/\/github\.com\/([^/]+\/[^/]+)$/i);
    if (m) return m[1];
    m = url.match(/^git@github\.com:([^/]+\/[^/]+)$/i);
    if (m) return m[1];
    m = url.match(/^ssh:\/\/git@github\.com\/([^/]+\/[^/]+)$/i);
    if (m) return m[1];
    return '';
}

export function readMirror(): Record<string, RepoMeta> {
    try {
        const raw = localStorage.getItem(STORE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_error) {
        return {};
    }
}

function writeMirror(mirror: Record<string, RepoMeta>) {
    try {
        localStorage.setItem(STORE_KEY, JSON.stringify(mirror));
    } catch (_error) {
        /* quota is irrelevant: the mirror is a cache */
    }
}

/** Slugs whose cache entry expired (or never existed), oldest first. */
export function staleSlugs(slugs: string[], mirror: Record<string, RepoMeta> = readMirror()): string[] {
    const now = Date.now();
    return slugs
        .filter((slug) => {
            const entry = mirror[slug];
            if (!entry) return true;
            return now - (entry.fetchedAt || 0) > (entry.notFound ? DEAD_MS : FRESH_MS);
        })
        .sort((a, b) => (mirror[a]?.fetchedAt || 0) - (mirror[b]?.fetchedAt || 0));
}

async function fetchOne(slug: string, settings?: AppSettings): Promise<RepoMeta> {
    const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'WOSAI-Launcher'
    };
    const token = (settings?.githubToken || '').trim();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15000);
    try {
        const response = await fetch(`https://api.github.com/repos/${slug}`, {
            headers,
            signal: controller.signal
        });
        if (response.status === 404) {
            return { stars: 0, pushedAt: '', archived: false, notFound: true, fetchedAt: Date.now() };
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        return {
            stars: Number(data.stargazers_count) || 0,
            pushedAt: String(data.pushed_at || ''),
            archived: Boolean(data.archived),
            notFound: false,
            fetchedAt: Date.now()
        };
    } finally {
        window.clearTimeout(timer);
    }
}

/**
 * Return the mirror for the given slugs (cache first, so the list is usable
 * offline), then refresh stale entries in the background and write through.
 * `onUpdate` fires once per refreshed repo so the UI can repaint incrementally.
 */
export async function loadRepoMeta(
    slugs: string[],
    settings?: AppSettings,
    onUpdate?: (slug: string, meta: RepoMeta) => void
): Promise<Record<string, RepoMeta>> {
    const unique = [...new Set(slugs.filter(Boolean))];
    const mirror = readMirror();
    const stale = staleSlugs(unique, mirror).slice(0, CYCLE_CAP);
    if (!stale.length) return mirror;

    // Small wave concurrency: the anonymous API budget is 60/h, a token 5000/h.
    const queue = [...stale];
    const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
        while (queue.length) {
            const slug = queue.shift()!;
            try {
                const meta = await fetchOne(slug, settings);
                mirror[slug] = meta;
                writeMirror(mirror);
                if (onUpdate) onUpdate(slug, meta);
            } catch (_error) {
                // Network/rate failure: keep the stale entry untouched; the TTL
                // makes it eligible again next session.
            }
        }
    });
    await Promise.allSettled(workers);
    return mirror;
}

/** Badge state for one installed plugin row. */
export function metaFlags(
    meta: RepoMeta | undefined,
    hasRemote: boolean
): { fresh: boolean; orphaned: boolean } {
    const orphaned = hasRemote ? Boolean(meta && meta.notFound) : true;
    const fresh = Boolean(
        meta &&
        !meta.notFound &&
        meta.pushedAt &&
        Date.now() - new Date(meta.pushedAt).getTime() < FRESH_UPSTREAM_MS
    );
    return { fresh, orphaned };
}

'use strict';

/**
 * Remote announcement feed (adapted from ComfyUI-Mie-Package-Launcher
 * services/announcement_service.py).
 *
 * Fetches a small JSON index of notices (release news, service advisories) from
 * a content repo, caches it on disk with a TTL, and de-duplicates by content
 * hash so a re-fetch that changes nothing does not re-notify. Multi-source
 * fallback keeps it working when GitHub is blocked.
 *
 * The index format (owner-controlled JSON):
 *   { "version": 1, "announcements": [ { "id","title","body","url","date","level" } ] }
 *
 * Fetch uses global fetch; the launcher's Chromium session proxy already applies
 * to renderer fetches, and main-process fetch inherits the HTTP(S)_PROXY env the
 * proxy-service sets.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('node:crypto');
const { netFetch } = require('./net-fetch.cjs');

const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6h
const SOURCES = [
    'https://raw.githubusercontent.com/xujianjian2004/WOSAI_Launcher/main/announcements.json',
    'https://cdn.jsdelivr.net/gh/xujianjian2004/WOSAI_Launcher@main/announcements.json',
    'https://gitee.com/xujianjian2004/WOSAI_Launcher/raw/main/announcements.json'
];

function cacheFile(launcherDir) {
    return path.join(launcherDir, '.launcher', 'announcements.json');
}

function hashOf(text) {
    return crypto
        .createHash('sha256')
        .update(String(text || ''), 'utf8')
        .digest('hex')
        .slice(0, 16);
}

/** Normalize + harden the feed: drop malformed entries, cap length, coerce fields. */
function normalizeIndex(payload) {
    const list = payload && Array.isArray(payload.announcements) ? payload.announcements : [];
    const out = [];
    for (const item of list.slice(0, 50)) {
        if (!item || typeof item !== 'object') continue;
        const title = String(item.title || '').trim();
        if (!title) continue;
        out.push({
            id: String(item.id || hashOf(title + (item.date || ''))),
            title,
            body: String(item.body || '').slice(0, 2000),
            url: /^https:\/\//i.test(String(item.url || '')) ? String(item.url) : '',
            date: String(item.date || ''),
            level: ['info', 'warning', 'critical'].includes(item.level) ? item.level : 'info'
        });
    }
    return out;
}

function readCache(launcherDir) {
    try {
        const raw = JSON.parse(fs.readFileSync(cacheFile(launcherDir), 'utf8'));
        return raw && Array.isArray(raw.items) ? raw : null;
    } catch (_error) {
        return null;
    }
}

function writeCache(launcherDir, items, etagHash) {
    try {
        fs.mkdirSync(path.dirname(cacheFile(launcherDir)), { recursive: true });
        const tmp = `${cacheFile(launcherDir)}.tmp`;
        fs.writeFileSync(
            tmp,
            JSON.stringify({ fetchedAt: Date.now(), hash: etagHash, items }, null, 2),
            'utf8'
        );
        fs.renameSync(tmp, cacheFile(launcherDir));
    } catch (_error) {
        /* cache is best-effort */
    }
}

async function fetchIndex(timeoutMs = 12000) {
    for (const url of SOURCES) {
        try {
            const res = await netFetch(url, {
                headers: { 'User-Agent': 'WOSAI-Launcher' },
                signal: AbortSignal.timeout(timeoutMs)
            });
            if (!res.ok) continue;
            const text = await res.text();
            const json = JSON.parse(text);
            return { items: normalizeIndex(json), hash: hashOf(text) };
        } catch (_error) {
            // try next source
        }
    }
    return null;
}

/**
 * Get announcements, preferring a fresh fetch but falling back to the cache when
 * offline or when the cache is still within TTL. `readIds` are filtered out by the
 * caller (UI), not here.
 */
async function getAnnouncements(launcherDir, { force = false } = {}) {
    const cache = readCache(launcherDir);
    const fresh = cache && Date.now() - (cache.fetchedAt || 0) < CACHE_TTL_MS;
    if (fresh && !force) return { ok: true, items: cache.items, fromCache: true, fetchedAt: cache.fetchedAt };
    const fetched = await fetchIndex();
    if (fetched) {
        // Content-hash dedup: unchanged feed still refreshes the timer but does not
        // count as "new".
        const changed = !cache || cache.hash !== fetched.hash;
        writeCache(launcherDir, fetched.items, fetched.hash);
        return { ok: true, items: fetched.items, fromCache: false, changed, hash: fetched.hash };
    }
    if (cache)
        return { ok: true, items: cache.items, fromCache: true, stale: true, fetchedAt: cache.fetchedAt };
    return { ok: false, code: 'UNREACHABLE', items: [] };
}

module.exports = {
    CACHE_TTL_MS,
    SOURCES,
    normalizeIndex,
    hashOf,
    getAnnouncements,
    readCache
};

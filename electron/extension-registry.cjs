'use strict';

/**
 * Official Comfy registry search: fetch one page of extensions for the
 * "install new extension" list and normalize the payload for the UI.
 */
const { fail } = require('./child-run.cjs');
const { netFetch } = require('./net-fetch.cjs');

const REGISTRY_BASE = 'https://api.comfy.org';

async function searchRegistry({ query = '', page = 1 } = {}) {
    const q = String(query || '').trim();
    const limit = 30;
    const url = q
        ? `${REGISTRY_BASE}/nodes/search?search=${encodeURIComponent(q)}&limit=${limit}&page=${page}`
        : `${REGISTRY_BASE}/nodes?limit=${limit}&page=${page}`;
    const response = await netFetch(url, {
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
        items: nodes.map((node) => ({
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

module.exports = { searchRegistry, REGISTRY_BASE };

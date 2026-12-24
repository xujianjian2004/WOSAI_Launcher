/**
 * URLs that reach an <a href>, window.open, or shell.openExternal come from
 * places a remote party can influence: a custom-node's `.git/config` remote,
 * the Comfy Registry `repository` field, or a checkout's `git remote get-url`.
 * A `javascript:` (or `data:`) value there executes script in the renderer on
 * click, which — with the full electronAPI bridge exposed — is a code-execution
 * path. Anything that is not an absolute http(s) URL is rejected.
 */
export function safeHttpUrl(value: unknown): string {
    const raw = String(value || '').trim();
    if (!raw) return '';
    let parsed: URL;
    try {
        parsed = new URL(raw);
    } catch (_error) {
        return '';
    }
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : '';
}

/**
 * Normalise any git remote URL into a clickable repo web URL so the plugin row's
 * 仓库链接 column works for SSH installs too, not just https. Handles:
 *   - https://host/owner/repo(.git)      → returned as-is
 *   - ssh://[user@]host[:port]/o/r(.git)  → https://host/o/r
 *   - git://host/o/r(.git)                → https://host/o/r
 *   - [user@]host:o/r(.git)  (scp-style)  → https://host/o/r
 * Returns '' for anything that is not a network git remote (a local path, a
 * Windows drive letter, a bare host, junk) so callers render '—'. The result is
 * always http(s); still feed it through safeHttpUrl before putting it in an href.
 */
export function remoteToWebUrl(remote: unknown): string {
    const raw = String(remote || '').trim();
    if (!raw) return '';
    // Already a web URL: keep the existing behaviour (only drop a trailing slash).
    if (/^https?:\/\/\S+$/i.test(raw)) return raw.replace(/\/+$/, '');
    const uri = raw.match(/^(?:ssh|git):\/\/(?:[^/@]*@)?([^/:]+)(?::\d+)?\/(.+)$/i);
    if (uri) return hostPathToWebUrl(uri[1], uri[2]);
    const scp = raw.match(/^(?:[^@/]+@)?([^/:]+):(.+)$/);
    if (scp) return hostPathToWebUrl(scp[1], scp[2]);
    return '';
}

function hostPathToWebUrl(host: string, pathPart: string): string {
    const h = host
        .trim()
        .toLowerCase()
        .replace(/\.git$/i, '');
    const p = pathPart
        .trim()
        .replace(/\.git$/i, '')
        .replace(/^\/+/, '')
        .replace(/\/+$/, '');
    if (!h || !p) return '';
    // Require a dotted domain (or localhost): rejects single tokens like a drive letter.
    const looksHost =
        h === 'localhost' || /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h);
    if (!looksHost) return '';
    // Need at least owner/repo so we never link to a bare host.
    if (!/^[^/]+\/[^/]+/.test(p)) return '';
    return `https://${h}/${p}`;
}

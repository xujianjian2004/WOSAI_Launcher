'use strict';

/**
 * Global network proxy (adapted from ComfyUI-Mie-Package-Launcher utils/net.py).
 *
 * WOSAI already rewrites GitHub URLs through a mirror and injects PIP_INDEX_URL /
 * HF_ENDPOINT. What was missing is a single HTTP(S) forward proxy (a local Clash
 * / v2ray mixed port) that takes effect for *every* channel:
 *
 *   1. The launcher's own Chromium fetches (Comfy registry, GitHub API, downloads)
 *      -> session.defaultSession.setProxy.
 *   2. Python subprocesses (pip, huggingface_hub, urllib) -> HTTP(S)_PROXY env,
 *      which those libraries honour natively.
 *   3. git -> the same HTTP(S)_PROXY env: git talks HTTP through libcurl, which
 *      reads http_proxy/https_proxy (and no_proxy) unless http.proxy is set in
 *      a git config. This module used to inject http.proxy through GIT_CONFIG_*,
 *      which clobbered — and was clobbered by — the safe.directory block owned
 *      by git-safe-dir.cjs (same env keys, last writer wins). The env vars alone
 *      cover git, so the GIT_CONFIG_* namespace is left to git-safe-dir.cjs.
 *
 * All of it is driven by two settings (useProxy + proxyUrl) and can be toggled
 * live; apply() is idempotent and safe to call on every settings save.
 * With the manual proxy OFF the launcher follows the SYSTEM proxy instead of
 * forcing direct: a running v2rayN/Clash then covers Chromium AND (via the
 * resolved address injected into the environment) git and pip as well.
 */

const envKeys = ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy'];

function normalizeProxy(rawUrl) {
    const value = String(rawUrl || '').trim();
    if (!value) return '';
    // A real URI scheme is ALPHA *( ALPHA / DIGIT / "+" / "-" / "." ). Detect one so
    // e.g. "socks5://x" is recognised as already-schemed (then rejected below)
    // instead of being mangled into "http://socks5://x".
    const alreadySchemed = /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
    const withScheme = alreadySchemed ? value : `http://${value}`;
    try {
        const parsed = new URL(withScheme);
        if (!/^https?:$/.test(parsed.protocol)) return '';
        return parsed.toString().replace(/\/$/, '');
    } catch (_error) {
        return '';
    }
}

/** Update the process environment so every spawned child inherits the proxy. */
function setProxyEnv(proxy) {
    if (proxy) {
        for (const key of envKeys) process.env[key] = proxy;
        // Leave localhost/127.0.0.1 and the ComfyUI server direct.
        process.env.NO_PROXY = process.env.NO_PROXY || 'localhost,127.0.0.1,::1';
    } else {
        for (const key of envKeys) delete process.env[key];
    }
}

function applyProcessEnv(settings) {
    const proxy = settings && settings.useProxy ? normalizeProxy(settings.proxyUrl) : '';
    setProxyEnv(proxy);
    return { enabled: Boolean(proxy), proxy };
}

/**
 * Ask Chromium which proxy it would actually use for GitHub. With a system
 * proxy on (v2rayN / Clash "system proxy mode") this answers
 * "PROXY 127.0.0.1:10808"; without one, "DIRECT". git and pip ignore the
 * Windows system proxy entirely, so this is how they learn about it too.
 */
async function detectSystemProxy(session) {
    if (!session || typeof session.resolveProxy !== 'function') return '';
    try {
        const line = String(await session.resolveProxy('https://api.github.com'));
        const m = line.match(/PROXY\s+([A-Za-z0-9.\-:[\]]+)/);
        return m ? normalizeProxy(m[1]) : '';
    } catch (_error) {
        return '';
    }
}

/**
 * Apply the proxy to a Chromium session (Electron default session).
 * No explicit proxy means SYSTEM — pinning `direct` here used to bypass a
 * running v2rayN/Clash system proxy, and the version list died on networks
 * where GitHub is only reachable through it.
 */
function applyChromiumProxy(session, settings) {
    if (!session || typeof session.setProxy !== 'function') return Promise.resolve(false);
    const proxy = settings && settings.useProxy ? normalizeProxy(settings.proxyUrl) : '';
    const mode = proxy
        ? { mode: 'fixed_servers', proxyRules: proxy, proxyBypassRules: '<local>' }
        : { mode: 'system' };
    return session
        .setProxy(mode)
        .then(() => true)
        .catch((error) => {
            console.error('[proxy] setProxy failed:', error && error.message);
            return false;
        });
}

/** One-shot apply of both layers. Returns a small status object. */
async function apply(settings, session) {
    const explicit = settings && settings.useProxy ? normalizeProxy(settings.proxyUrl) : '';
    if (explicit) {
        const proc = applyProcessEnv(settings);
        const chromium = await applyChromiumProxy(session, settings);
        return { ...proc, chromiumApplied: chromium, source: 'manual' };
    }
    // Manual proxy off: Chromium follows the system, and the system proxy (when
    // one answers for GitHub) is mirrored into the subprocess environment so git
    // fetches and pip installs take the same path the user just enabled.
    const chromium = await applyChromiumProxy(session, settings);
    const system = await detectSystemProxy(session);
    setProxyEnv(system);
    return {
        enabled: Boolean(system),
        proxy: system,
        chromiumApplied: chromium,
        source: system ? 'system' : 'none'
    };
}

module.exports = {
    normalizeProxy,
    applyProcessEnv,
    applyChromiumProxy,
    apply,
    detectSystemProxy,
    envKeys
};

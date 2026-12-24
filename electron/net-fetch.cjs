'use strict';

/**
 * Proxy-aware fetch for the Electron main process.
 *
 * Node's built-in `fetch` (undici) ignores both `session.setProxy(...)` and the
 * HTTP(S)_PROXY environment variables, so the launcher's main-process network
 * calls (GitHub release index, Comfy registry, announcement feed, asset download)
 * would silently bypass a user's proxy — unlike Chromium renderer requests.
 *
 * `electron.net.fetch` routes through the session's network context, so it honors
 * the proxy configured by proxy-service. We prefer it and fall back to global
 * fetch when Electron's net layer isn't available (e.g. unit tests, or a call
 * before app.ready).
 */

const { assertSafeUrl } = require('./net-guard.cjs');

const MAX_REDIRECTS = 5;

async function netFetch(input, init = {}) {
    // One choke point for the SSRF posture; callers that deliberately talk to
    // localhost (the ComfyUI API) pass allowInternal.
    const allowInternal = Boolean(init.allowInternal);
    if (allowInternal) init = { ...init, allowInternal: undefined };
    let currentUrl = typeof input === 'string' ? input : (input && input.url) || String(input);
    assertSafeUrl(currentUrl, { allowInternal });
    const doFetch = (url, opts) => {
        try {
            const { net } = require('electron');
            if (net && typeof net.fetch === 'function') return net.fetch(url, opts);
        } catch (_error) {
            // electron may not be loadable outside the runtime; fall through
        }
        return fetch(url, opts);
    };
    // Internal (localhost ComfyUI) calls keep the platform's redirect handling.
    if (allowInternal) return doFetch(currentUrl, init);
    // SSRF posture: the initial URL is only half the story. Both net.fetch and
    // global fetch FOLLOW redirects by default, so a public mirror / announcement
    // feed could 302 the request into 169.254.169.254 or a loopback service and
    // never be re-checked. Drive redirects manually and re-run assertSafeUrl on
    // every hop so an off-box origin cannot bridge into the LAN.
    const opts = { ...init, redirect: 'manual' };
    let res = await doFetch(currentUrl, opts);
    let hops = 0;
    while (res.status >= 300 && res.status < 400 && res.headers && res.headers.get('location')) {
        if (hops++ >= MAX_REDIRECTS)
            throw Object.assign(new Error('重定向次数过多'), { code: 'SSRF_BLOCKED' });
        let next;
        try {
            next = new URL(res.headers.get('location'), currentUrl);
        } catch (_error) {
            throw Object.assign(new Error('非法重定向地址'), { code: 'SSRF_BLOCKED' });
        }
        // Free the redirect socket before opening the next one.
        try {
            res.body && res.body.cancel && res.body.cancel();
        } catch (_error) {
            /* gone */
        }
        assertSafeUrl(next.toString(), { allowInternal });
        currentUrl = next.toString();
        res = await doFetch(currentUrl, opts);
    }
    return res;
}

/**
 * Race candidate URLs (Astral-style multi-source download): every candidate
 * starts in parallel and the FIRST one that answers 2xx and actually yields
 * bytes wins; the losers are aborted. A candidate that 404s or stalls is not
 * allowed to hold the download hostage — if none wins within timeoutMs the
 * last error surfaces.
 *
 * Returns { url, response } with a replayable body stream.
 */
async function raceFetch(urls, { headers = {}, timeoutMs = 20000, allowInternal = false } = {}) {
    const list = Array.isArray(urls) ? urls.filter(Boolean) : [urls].filter(Boolean);
    if (!list.length) throw Object.assign(new Error('没有可用的下载地址'), { code: 'NO_URLS' });
    const controllers = list.map(() => new AbortController());
    let timer = null;
    try {
        return await new Promise((resolve, reject) => {
            let pending = list.length;
            let lastError = null;
            let settled = false;
            const failAll = (except = -1) =>
                list.forEach((_, i) => {
                    if (i !== except) {
                        try {
                            controllers[i].abort();
                        } catch (_e) {
                            /* gone */
                        }
                    }
                });
            const win = (index, result) => {
                settled = true;
                if (timer) clearTimeout(timer);
                // Abort every LOSER only — killing the winner's controller here would
                // tear down the very connection whose body is still being streamed.
                failAll(index);
                resolve(result);
            };
            timer = setTimeout(() => {
                failAll();
                if (!settled)
                    reject(
                        Object.assign(new Error(`所有下载源均无响应（${timeoutMs}ms）`), {
                            code: 'RACE_TIMEOUT',
                            cause: lastError
                        })
                    );
            }, timeoutMs);
            list.forEach((url, index) => {
                (async () => {
                    const res = await netFetch(url, {
                        headers,
                        signal: controllers[index].signal,
                        allowInternal
                    });
                    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
                    // Demand the first byte before declaring victory: a dead pipe that
                    // only produced headers must not win the race.
                    const reader = res.body && res.body.getReader ? res.body.getReader() : null;
                    let firstChunk = null;
                    if (reader) {
                        const step = await reader.read();
                        if (step.done && !step.value) throw new Error('空响应体');
                        firstChunk = step.value ? Buffer.from(step.value) : null;
                    }
                    const replay =
                        reader && firstChunk
                            ? new Response(
                                  new ReadableStream({
                                      start(push) {
                                          if (firstChunk) push.enqueue(firstChunk);
                                          return pump();
                                          async function pump() {
                                              try {
                                                  for (;;) {
                                                      const next = await reader.read();
                                                      if (next.done) break;
                                                      push.enqueue(next.value);
                                                  }
                                                  push.close();
                                              } catch (error) {
                                                  // Mid-stream failure (or consumer cancel) must error
                                                  // the stream so `for await` rejects instead of hanging
                                                  // forever on a stream that never closes.
                                                  try {
                                                      push.error(error);
                                                  } catch (_ignored) {
                                                      /* stream already closed or cancelled */
                                                  }
                                              }
                                          }
                                      },
                                      cancel(reason) {
                                          return reader.cancel(reason);
                                      }
                                  }),
                                  { status: res.status, statusText: res.statusText, headers: res.headers }
                              )
                            : res;
                    win(index, { url, response: replay });
                })().catch((error) => {
                    lastError = error;
                    pending -= 1;
                    if (!settled && pending === 0) {
                        if (timer) clearTimeout(timer);
                        reject(
                            Object.assign(lastError || new Error('所有下载源均失败'), {
                                code: 'RACE_ALL_FAILED'
                            })
                        );
                    }
                });
            });
        });
    } finally {
        if (timer) clearTimeout(timer);
    }
}

module.exports = { netFetch, raceFetch };

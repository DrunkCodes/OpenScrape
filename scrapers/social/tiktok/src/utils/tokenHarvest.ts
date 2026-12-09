/**
 * Short-lived browser session to harvest signing tokens from live TikTok XHRs.
 *
 * Browser opens → captures tokens from signed XHR URLs → closes.
 * HTTP client then reuses tokens on the same sticky proxy IP.
 */

import { DEFAULT_UA, TIKTOK_WEB_BASE } from './constants.js';
import { parseItemList, type TikTokVideo } from './parse.js';
import { markBrowserRefresh, type TikTokSession } from './sessionStore.js';
import type { ProxyEnvConfig } from './proxy.js';
import { withCountryRouting, withSessionId } from './proxy.js';

/** Tokens extracted from a live signed XHR URL (+ cookies). */
export interface XhrTokenBundle {
    msToken: string | null;
    xGnarly: string | null;
    xDynosaur: string | null;
    xBogus: string | null;
    deviceId: string | null;
    odinId: string | null;
    cookies: Record<string, string>;
    queryTemplate: Record<string, string>;
    apiPath: string | null;
    /** Full signed request URL from the best item API call — use for immediate HTTP replay. */
    bestRequestUrl: string | null;
    /** Prefer search/item/full captures when present. */
    searchRequestUrl: string | null;
    relatedRequestUrl: string | null;
    videos: TikTokVideo[];
    payloads: number;
    harvestedAt: number;
    stickySessionId?: string;
    capturedRequestCount: number;
}

const ITEM_API_MARKERS = [
    '/api/search/item/full',
    '/api/related/item_list',
    '/api/challenge/item_list',
    '/api/recommend/item_list',
    '/api/post/item_list',
] as const;

function proxyForPlaywright(
    config?: ProxyEnvConfig | null,
    stickySessionId?: string,
): { server: string; username?: string; password?: string } | undefined {
    if (!config?.host || !config.port) return undefined;
    let username = config.username;
    if (username && config.country) {
        username = withCountryRouting(username, config.country);
    }
    if (username && stickySessionId) {
        username = withSessionId(username, stickySessionId);
    }
    const out: { server: string; username?: string; password?: string } = {
        server: `http://${config.host}:${config.port}`,
    };
    if (username && config.password) {
        out.username = username;
        out.password = config.password;
    }
    return out;
}

function parseQuery(url: string): Record<string, string> {
    try {
        const u = new URL(url);
        const out: Record<string, string> = {};
        for (const [k, v] of u.searchParams.entries()) {
            out[k] = v;
        }
        return out;
    } catch {
        return {};
    }
}

function scoreTokenUrl(url: string, query: Record<string, string>): number {
    let score = 0;
    if (url.includes('/api/search/item/full')) score += 100;
    else if (url.includes('/api/related/item_list')) score += 80;
    else if (url.includes('/api/challenge/item_list')) score += 70;
    else if (url.includes('/api/recommend/item_list')) score += 60;
    else if (url.includes('/api/post/item_list')) score += 50;
    if (query.msToken) score += 15;
    if (query['X-Gnarly']) score += 30;
    if (query['X-Dynosaur']) score += 20;
    if (query.device_id) score += 5;
    if (query.odinId) score += 5;
    return score;
}

function emptyBundle(): XhrTokenBundle {
    return {
        msToken: null,
        xGnarly: null,
        xDynosaur: null,
        xBogus: null,
        deviceId: null,
        odinId: null,
        cookies: {},
        queryTemplate: {},
        apiPath: null,
        bestRequestUrl: null,
        searchRequestUrl: null,
        relatedRequestUrl: null,
        videos: [],
        payloads: 0,
        harvestedAt: Date.now() / 1000,
        capturedRequestCount: 0,
    };
}

/**
 * Open Chromium briefly, hit search pages, harvest signed XHR tokens + cookies.
 * Always closes the browser before returning.
 *
 * Pass stickySessionId so harvest egress IP matches the HTTP client sticky session.
 */
export async function harvestXhrTokens(
    queries: string[],
    options: {
        maxQueries?: number;
        proxyConfig?: ProxyEnvConfig | null;
        /** Same sticky session id the HTTP client uses (DataImpulse __sessid). */
        stickySessionId?: string;
        log?: (message: string) => void;
        seedVideoUrl?: string;
    } = {},
): Promise<XhrTokenBundle> {
    const maxQueries = options.maxQueries ?? 2;
    const seeds = queries.map((q) => q.trim()).filter(Boolean).slice(0, maxQueries);
    const empty = emptyBundle();
    empty.stickySessionId = options.stickySessionId;
    if (!seeds.length && !options.seedVideoUrl) return empty;

    let playwright: typeof import('playwright');
    try {
        playwright = await import('playwright');
    } catch {
        options.log?.('Playwright not available — XHR token harvest skipped');
        return empty;
    }

    type CapturedReq = { url: string; query: Record<string, string>; path: string };
    const capturedReqs: CapturedReq[] = [];
    const capturedBodies: Record<string, unknown>[] = [];
    let cookieMap: Record<string, string> = {};

    const pwProxy = proxyForPlaywright(options.proxyConfig, options.stickySessionId);
    if (pwProxy) {
        options.log?.(
            `Playwright proxy: ${pwProxy.server} user=${pwProxy.username ? pwProxy.username.replace(/:[^@]+$/, '') : 'n/a'}`,
        );
    }

    try {
        const browser = await playwright.chromium.launch({
            headless: true,
            args: ['--disable-blink-features=AutomationControlled'],
        });
        try {
            const context = await browser.newContext({
                proxy: pwProxy,
                viewport: { width: 1365, height: 900 },
                locale: 'en-US',
                userAgent: DEFAULT_UA,
            });
            const page = await context.newPage();

            page.on('request', (request) => {
                try {
                    const url = request.url();
                    if (!ITEM_API_MARKERS.some((m) => url.includes(m))) return;
                    const query = parseQuery(url);
                    let path = '/';
                    try {
                        path = new URL(url).pathname;
                    } catch {
                        /* ignore */
                    }
                    capturedReqs.push({ url, query, path });
                } catch {
                    /* ignore */
                }
            });

            page.on('response', async (response) => {
                try {
                    const url = response.url();
                    if (response.status() !== 200) return;
                    if (!ITEM_API_MARKERS.some((m) => url.includes(m))) return;
                    const text = await response.text();
                    if (!text || text.length < 200) return;
                    if (!text.includes('itemList') && !text.includes('item_list')) return;
                    const data = JSON.parse(text) as unknown;
                    if (data && typeof data === 'object') {
                        capturedBodies.push(data as Record<string, unknown>);
                    }
                } catch {
                    /* ignore */
                }
            });

            // Warm homepage first (cookies)
            try {
                await page.goto(TIKTOK_WEB_BASE + '/', {
                    waitUntil: 'domcontentloaded',
                    timeout: 45_000,
                });
                await page.waitForTimeout(2500);
            } catch {
                /* continue */
            }

            for (const query of seeds) {
                const searchUrl = `${TIKTOK_WEB_BASE}/search/video?q=${encodeURIComponent(query)}`;
                try {
                    options.log?.(`XHR harvest: open search "${query}"`);
                    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
                    await page.waitForTimeout(8000);
                    await page.mouse.wheel(0, 2000);
                    await page.waitForTimeout(4000);
                    await page.mouse.wheel(0, 2000);
                    await page.waitForTimeout(3000);
                } catch (err) {
                    options.log?.(
                        `XHR harvest page failed for "${query}": ${err instanceof Error ? err.message : String(err)}`,
                    );
                }
            }

            if (options.seedVideoUrl) {
                try {
                    options.log?.('XHR harvest: open seed video for related XHR');
                    await page.goto(options.seedVideoUrl, {
                        waitUntil: 'domcontentloaded',
                        timeout: 60_000,
                    });
                    await page.waitForTimeout(8000);
                    await page.mouse.wheel(0, 1400);
                    await page.waitForTimeout(3500);
                } catch (err) {
                    options.log?.(
                        `XHR harvest video page failed: ${err instanceof Error ? err.message : String(err)}`,
                    );
                }
            }

            const cookies = await context.cookies();
            cookieMap = Object.fromEntries(cookies.map((c) => [c.name, c.value]));
            await context.close();
        } finally {
            await browser.close();
        }
    } catch (err) {
        options.log?.(
            `XHR token harvest failed: ${err instanceof Error ? err.message : String(err)}`,
        );
        return empty;
    }

    let best: CapturedReq | null = null;
    let bestScore = -1;
    for (const req of capturedReqs) {
        const s = scoreTokenUrl(req.url, req.query);
        if (s > bestScore) {
            bestScore = s;
            best = req;
        }
    }

    // Merge device ids from any captured request if best lacks them
    const anyWithDevice = capturedReqs.find((r) => r.query.device_id && r.query.odinId);

    const q = best?.query ?? anyWithDevice?.query ?? {};
    const msFromCookie = cookieMap.msToken ?? null;
    const msFromQuery =
        capturedReqs.map((r) => r.query.msToken).find((t) => t && t.length > 10) ||
        q.msToken ||
        null;
    const gnarly =
        capturedReqs.map((r) => r.query['X-Gnarly']).find((t) => t && t.length > 20) ||
        q['X-Gnarly'] ||
        null;
    const dynosaur =
        capturedReqs.map((r) => r.query['X-Dynosaur']).find((t) => t && t.length > 20) ||
        q['X-Dynosaur'] ||
        null;

    const videos: TikTokVideo[] = [];
    const seen = new Set<string>();
    for (const payload of capturedBodies) {
        for (const video of parseItemList(payload, { limit: 40, source: 'xhr_capture' })) {
            if (seen.has(video.id)) continue;
            seen.add(video.id);
            videos.push(video);
        }
    }

    const searchReq = [...capturedReqs].reverse().find((r) => r.url.includes('/api/search/item/full'));
    const relatedReq = [...capturedReqs].reverse().find((r) => r.url.includes('/api/related/item_list'));

    const bundle: XhrTokenBundle = {
        msToken: msFromQuery || msFromCookie,
        xGnarly: gnarly,
        xDynosaur: dynosaur,
        xBogus: q['X-Bogus'] || null,
        deviceId: q.device_id || anyWithDevice?.query.device_id || null,
        odinId: q.odinId || anyWithDevice?.query.odinId || null,
        cookies: cookieMap,
        queryTemplate: q,
        apiPath: best?.path ?? null,
        bestRequestUrl: best?.url ?? null,
        searchRequestUrl: searchReq?.url ?? null,
        relatedRequestUrl: relatedReq?.url ?? null,
        videos,
        payloads: capturedBodies.length,
        harvestedAt: Date.now() / 1000,
        stickySessionId: options.stickySessionId,
        capturedRequestCount: capturedReqs.length,
    };

    markBrowserRefresh({
        ms_token: bundle.msToken ?? undefined,
        device_id: bundle.deviceId ?? undefined,
        odin_id: bundle.odinId ?? undefined,
        x_gnarly: bundle.xGnarly ?? undefined,
        x_dynosaur: bundle.xDynosaur ?? undefined,
        cookies: cookieMap,
        query_template: bundle.queryTemplate,
        api_path: bundle.apiPath ?? undefined,
        video_count: videos.length,
        payloads: capturedBodies.length,
        captured_reqs: capturedReqs.length,
    });

    options.log?.(
        `XHR harvest done: ${capturedReqs.length} signed request(s), ` +
            `${capturedBodies.length} item payload(s), ` +
            `msToken=${bundle.msToken ? 'yes' : 'no'}, ` +
            `Gnarly=${bundle.xGnarly ? 'yes' : 'no'}, ` +
            `device=${bundle.deviceId ? 'yes' : 'no'} — browser closed`,
    );

    return bundle;
}

export function bundleToSession(bundle: XhrTokenBundle): TikTokSession {
    return {
        saved_at: bundle.harvestedAt,
        last_mode: 'browser_xhr',
        last_browser_ok_at: bundle.harvestedAt,
        ms_token: bundle.msToken ?? undefined,
        device_id: bundle.deviceId ?? undefined,
        odin_id: bundle.odinId ?? undefined,
        x_gnarly: bundle.xGnarly ?? undefined,
        x_dynosaur: bundle.xDynosaur ?? undefined,
        cookies: bundle.cookies,
        query_template: bundle.queryTemplate,
        api_path: bundle.apiPath ?? undefined,
    };
}

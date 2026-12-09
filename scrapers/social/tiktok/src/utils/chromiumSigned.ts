/**
 * Chromium-backed signed HTTP.
 *
 * Finding (live): got-scraping cannot replay even an exact signed XHR URL —
 * TikTok returns empty body (TLS / client fingerprint binding).
 *
 * The working channel is fetch() inside Chromium with the harvested cookies,
 * on the same sticky residential IP. Browser stays open for the token session
 * and is closed on dispose / IP refresh.
 */

import type { Browser, BrowserContext, Page } from 'playwright';
import { DEFAULT_UA, TIKTOK_WEB_BASE } from './constants.js';
import type { ProxyEnvConfig } from './proxy.js';
import { withCountryRouting, withSessionId } from './proxy.js';
import { parseItemList, type TikTokVideo } from './parse.js';

export interface ChromiumSignedOptions {
    proxyConfig?: ProxyEnvConfig | null;
    stickySessionId: string;
    log?: (message: string) => void;
}

function proxyForPlaywright(
    config: ProxyEnvConfig | null | undefined,
    stickySessionId: string,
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

/** Map free-text keyword → hashtag path candidates (#cooking, #gymtips, …). */
export function keywordToTagCandidates(keyword: string): string[] {
    const raw = keyword.trim().replace(/^#/, '');
    if (!raw) return [];
    const lower = raw.toLowerCase();
    const noSpace = lower.replace(/[^\p{L}\p{N}]+/gu, '');
    const underscored = lower.replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '');
    const first = lower.split(/[^\p{L}\p{N}]+/u).filter(Boolean)[0] || '';
    const out: string[] = [];
    for (const t of [noSpace, underscored, first, lower.replace(/\s+/g, '')]) {
        if (t && t.length >= 2 && !out.includes(t)) out.push(t);
    }
    return out.slice(0, 4);
}

export class ChromiumSignedSession {
    private browser: Browser | null = null;
    private context: BrowserContext | null = null;
    private page: Page | null = null;
    private readonly log: (message: string) => void;
    private readonly proxyConfig: ProxyEnvConfig | null | undefined;
    private stickySessionId: string;
    private open = false;

    constructor(options: ChromiumSignedOptions) {
        this.proxyConfig = options.proxyConfig;
        this.stickySessionId = options.stickySessionId;
        this.log = options.log ?? (() => undefined);
    }

    isOpen(): boolean {
        return this.open && this.page != null;
    }

    getStickySessionId(): string {
        return this.stickySessionId;
    }

    async start(stickySessionId?: string): Promise<void> {
        if (stickySessionId) this.stickySessionId = stickySessionId;
        await this.close();

        const playwright = await import('playwright');
        const pwProxy = proxyForPlaywright(this.proxyConfig, this.stickySessionId);
        this.log(
            `Chromium signed session start (sess=${this.stickySessionId}${pwProxy ? ', proxy on' : ''})`,
        );

        this.browser = await playwright.chromium.launch({
            headless: true,
            args: ['--disable-blink-features=AutomationControlled'],
        });
        this.context = await this.browser.newContext({
            proxy: pwProxy,
            viewport: { width: 1365, height: 900 },
            locale: 'en-US',
            userAgent: DEFAULT_UA,
        });
        this.page = await this.context.newPage();
        this.open = true;

        try {
            await this.page.goto(`${TIKTOK_WEB_BASE}/`, {
                waitUntil: 'domcontentloaded',
                timeout: 45_000,
            });
            await this.page.waitForTimeout(2000);
        } catch (err) {
            this.log(
                `Chromium warm failed: ${err instanceof Error ? err.message : String(err)}`,
            );
        }
    }

    /** Apply cookies harvested from a prior XHR capture into this context. */
    async applyCookies(cookies: Record<string, string>): Promise<void> {
        if (!this.context) return;
        const list = Object.entries(cookies).map(([name, value]) => ({
            name,
            value,
            domain: '.tiktok.com',
            path: '/',
        }));
        if (list.length) await this.context.addCookies(list);
    }

    /**
     * Pure fetch inside Chromium (credentials included). This is the working
     * "HTTP with XHR tokens" channel when Node TLS is rejected.
     */
    async fetchText(
        url: string,
        options: { referer?: string } = {},
    ): Promise<{ status: number; body: string; bytes: number }> {
        if (!this.page) throw new Error('Chromium signed session not started');
        const referer = options.referer || `${TIKTOK_WEB_BASE}/`;
        const result = await this.page.evaluate(
            async ({ u, ref }) => {
                try {
                    const r = await fetch(u, {
                        credentials: 'include',
                        headers: {
                            Accept: '*/*',
                            Referer: ref,
                        },
                    });
                    const text = await r.text();
                    return { status: r.status, body: text, bytes: text.length };
                } catch (e) {
                    return {
                        status: 0,
                        body: '',
                        bytes: 0,
                        error: e instanceof Error ? e.message : String(e),
                    };
                }
            },
            { u: url, ref: referer },
        );
        return {
            status: result.status,
            body: result.body,
            bytes: result.bytes,
        };
    }

    async fetchJson(url: string, referer?: string): Promise<Record<string, unknown>> {
        const { status, body } = await this.fetchText(url, { referer });
        if (status >= 400 || !body.trim()) return {};
        try {
            const data = JSON.parse(body) as unknown;
            if (data && typeof data === 'object' && !Array.isArray(data)) {
                return data as Record<string, unknown>;
            }
            return { data };
        } catch {
            return {};
        }
    }

    /**
     * Keyword → videos via live XHR capture (one-shot responses).
     *
     * Live finding (2026-07):
     *   - /search/video is login-walled → never fires /api/search/item/full (403 if forced)
     *   - /tag/{keyword} fires /api/challenge/item_list with real keyword videos ✓
     *
     * Strategy: hashtag/tag page first, then classic search as fallback.
     */
    async searchVideosViaXhr(
        keyword: string,
        limit = 12,
        options: { preferredTags?: string[]; tryClassicSearch?: boolean } = {},
    ): Promise<{
        videos: TikTokVideo[];
        capturedUrls: string[];
        tokenMeta: Record<string, string>;
        strategy: string;
    }> {
        if (!this.page || !this.context) throw new Error('Chromium signed session not started');

        const captured: Record<string, unknown>[] = [];
        const capturedUrls: string[] = [];
        const tokenMeta: Record<string, string> = {};
        let strategy = 'none';

        const handleResponse = async (response: {
            url: () => string;
            status: () => number;
            text: () => Promise<string>;
        }) => {
            try {
                const url = response.url();
                if (response.status() !== 200) return;
                const isItemList =
                    url.includes('/api/challenge/item_list') ||
                    url.includes('/api/search/item/full') ||
                    url.includes('/api/search/general/full') ||
                    url.includes('/api/search/item/') ||
                    url.includes('/api/recommend/item_list') ||
                    url.includes('/api/post/item_list');
                if (!isItemList) return;

                const text = await response.text();
                if (!text || text.length < 200) return;
                if (!text.includes('itemList') && !text.includes('item_list')) return;
                capturedUrls.push(url);
                try {
                    const u = new URL(url);
                    for (const k of ['msToken', 'X-Gnarly', 'X-Dynosaur', 'device_id', 'odinId']) {
                        const v = u.searchParams.get(k);
                        if (v) tokenMeta[k] = v;
                    }
                } catch {
                    /* ignore */
                }
                const data = JSON.parse(text) as unknown;
                if (data && typeof data === 'object') {
                    captured.push(data as Record<string, unknown>);
                }
            } catch {
                /* ignore */
            }
        };

        const collectVideos = (): TikTokVideo[] => {
            const videos: TikTokVideo[] = [];
            const seen = new Set<string>();
            for (const payload of captured) {
                for (const v of parseItemList(payload, {
                    searchQuery: keyword,
                    limit: limit * 2,
                    source: 'chromium_xhr',
                })) {
                    if (seen.has(v.id)) continue;
                    seen.add(v.id);
                    videos.push(v);
                    if (videos.length >= limit) break;
                }
                if (videos.length >= limit) break;
            }
            return videos;
        };

        // Merge preferred (suggestion-ranked) tags with lexical fallbacks
        const tags: string[] = [];
        for (const t of [...(options.preferredTags ?? []), ...keywordToTagCandidates(keyword)]) {
            const clean = t.replace(/^#/, '').toLowerCase();
            if (clean && !tags.includes(clean)) tags.push(clean);
        }

        this.page.on('response', handleResponse);
        try {
            // ── 0) Classic search/item/full (usually login-walled; try once if requested) ──
            if (options.tryClassicSearch) {
                this.log(`Chromium classic search page for "${keyword}"…`);
                try {
                    const waitSearch = this.page
                        .waitForResponse(
                            (r) =>
                                r.status() === 200 &&
                                (r.url().includes('/api/search/item/full') ||
                                    r.url().includes('/api/search/general/full')),
                            { timeout: 12_000 },
                        )
                        .catch(() => null);
                    await this.page.goto(
                        `${TIKTOK_WEB_BASE}/search/video?q=${encodeURIComponent(keyword)}`,
                        { waitUntil: 'domcontentloaded', timeout: 60_000 },
                    );
                    await waitSearch;
                    await this.page.waitForTimeout(5000);
                    // In-page signed attempt via byted_acrawler (X-Bogus only; often 403)
                    const classic = await this.page.evaluate(async (kw) => {
                        // Browser context only — use any globals
                        const g = globalThis as any;
                        const qs = new URLSearchParams({
                            aid: '1988',
                            keyword: kw,
                            offset: '0',
                            count: '12',
                            from_page: 'search',
                            search_channel: 'video',
                            app_name: 'tiktok_web',
                            device_platform: 'web_pc',
                            region: 'US',
                            priority_region: 'US',
                        });
                        try {
                            const ac = g.byted_acrawler || g.window?.byted_acrawler;
                            if (ac?.frontierSign) {
                                const signed = ac.frontierSign(qs.toString()) || {};
                                for (const [k, v] of Object.entries(signed)) qs.set(k, String(v));
                            }
                        } catch {
                            /* ignore */
                        }
                        const m = String(g.document?.cookie || '').match(/(?:^|; )msToken=([^;]+)/);
                        if (m) qs.set('msToken', decodeURIComponent(m[1]));
                        try {
                            const r = await g.fetch(
                                `https://www.tiktok.com/api/search/item/full/?${qs}`,
                                {
                                    credentials: 'include',
                                    headers: {
                                        Accept: '*/*',
                                        Referer: g.location?.href || 'https://www.tiktok.com/',
                                    },
                                },
                            );
                            const text = await r.text();
                            return {
                                status: r.status as number,
                                bytes: text.length as number,
                                hasItem: text.includes('itemList') as boolean,
                            };
                        } catch (e) {
                            return { status: 0, bytes: 0, hasItem: false, error: String(e) };
                        }
                    }, keyword);
                    this.log(
                        `Classic search/item/full: status=${classic.status} bytes=${classic.bytes} hasItem=${classic.hasItem}`,
                    );
                    if (collectVideos().length > 0) {
                        strategy = 'classic_search';
                    }
                } catch (err) {
                    this.log(
                        `Classic search attempt: ${err instanceof Error ? err.message : String(err)}`,
                    );
                }
            }

            // ── 1) Tag / hashtag pages (reliable for keyword videos) ──
            if (collectVideos().length < limit) {
                for (const tag of tags.slice(0, 5)) {
                    if (collectVideos().length >= limit) break;
                    const before = captured.length;
                    const tagUrl = `${TIKTOK_WEB_BASE}/tag/${encodeURIComponent(tag)}`;
                    this.log(`Chromium keyword via tag: #${tag}`);
                    try {
                        const waitChallenge = this.page
                            .waitForResponse(
                                (r) =>
                                    r.status() === 200 &&
                                    r.url().includes('/api/challenge/item_list'),
                                { timeout: 18_000 },
                            )
                            .catch(() => null);
                        await this.page.goto(tagUrl, {
                            waitUntil: 'domcontentloaded',
                            timeout: 60_000,
                        });
                        await waitChallenge;
                        await this.page.waitForTimeout(4500);
                        await this.page.mouse.wheel(0, 2000);
                        await this.page.waitForTimeout(3000);
                    } catch (err) {
                        this.log(
                            `Tag page issue #${tag}: ${err instanceof Error ? err.message : String(err)}`,
                        );
                    }
                    if (captured.length > before && collectVideos().length > 0) {
                        strategy = strategy === 'classic_search' ? strategy : `tag:${tag}`;
                        if (collectVideos().length >= Math.min(limit, 8)) break;
                    }
                }
            }
        } finally {
            this.page.off('response', handleResponse);
        }

        const videos = collectVideos();
        this.log(
            `Keyword XHR done: strategy=${strategy} payloads=${captured.length} videos=${videos.length}`,
        );
        return { videos, capturedUrls, tokenMeta, strategy };
    }

    /**
     * Discover creators by keyword via /search/user page live XHR.
     * Pure HTTP user/preview is often captcha-blocked.
     */
    async searchUsersViaXhr(
        keyword: string,
        limit = 15,
    ): Promise<{ usernames: string[]; strategy: string }> {
        if (!this.page) throw new Error('Chromium signed session not started');
        const usernames: string[] = [];
        const seen = new Set<string>();

        const onResponse = async (response: {
            url: () => string;
            status: () => number;
            text: () => Promise<string>;
        }) => {
            try {
                const url = response.url();
                if (response.status() !== 200) return;
                if (!url.includes('/api/search/user') && !url.includes('user/search')) return;
                const text = await response.text();
                if (!text || text.length < 50) return;
                if (text.includes('verify_event') || text.includes('"code"')) return;
                let data: unknown;
                try {
                    data = JSON.parse(text);
                } catch {
                    return;
                }
                const walk = (obj: unknown, depth = 0) => {
                    if (depth > 10 || usernames.length >= limit || obj == null) return;
                    if (Array.isArray(obj)) {
                        for (const x of obj) walk(x, depth + 1);
                        return;
                    }
                    if (typeof obj === 'object') {
                        const r = obj as Record<string, unknown>;
                        const uid = String(r.uniqueId ?? r.unique_id ?? '').trim();
                        if (uid && !uid.includes(' ') && !seen.has(uid.toLowerCase())) {
                            seen.add(uid.toLowerCase());
                            usernames.push(uid);
                        }
                        for (const v of Object.values(r)) walk(v, depth + 1);
                    }
                };
                walk(data);
            } catch {
                /* ignore */
            }
        };

        this.page.on('response', onResponse);
        let strategy = 'none';
        try {
            this.log(`Chromium user search: "${keyword}"`);
            await this.page.goto(
                `${TIKTOK_WEB_BASE}/search/user?q=${encodeURIComponent(keyword)}`,
                { waitUntil: 'domcontentloaded', timeout: 60_000 },
            );
            await this.page.waitForTimeout(8000);
            await this.page.mouse.wheel(0, 1600);
            await this.page.waitForTimeout(4000);

            // DOM harvest of profile links
            try {
                const hrefs = await this.page.$$eval('a[href*="/@"]', (els) =>
                    els.map((e) => e.getAttribute('href') || '').filter(Boolean),
                );
                for (const href of hrefs) {
                    const m = href.match(/\/@([^/?#]+)/);
                    if (!m?.[1]) continue;
                    const uid = decodeURIComponent(m[1]);
                    if (uid && !seen.has(uid.toLowerCase())) {
                        seen.add(uid.toLowerCase());
                        usernames.push(uid);
                    }
                    if (usernames.length >= limit) break;
                }
                if (usernames.length) strategy = 'user_search_dom';
            } catch {
                /* ignore */
            }
            if (usernames.length && strategy === 'none') strategy = 'user_search_xhr';
        } finally {
            this.page.off('response', onResponse);
        }

        this.log(
            `User search "${keyword}": ${usernames.length} creator(s) strategy=${strategy}`,
        );
        return { usernames: usernames.slice(0, limit), strategy };
    }

    /**
     * User profile video grid via Chromium — capture post/item_list or page itemLists.
     */
    async userVideosViaXhr(
        username: string,
        limit = 20,
    ): Promise<{ videos: TikTokVideo[]; strategy: string }> {
        if (!this.page) throw new Error('Chromium signed session not started');
        const captured: Record<string, unknown>[] = [];
        const handleResponse = async (response: {
            url: () => string;
            status: () => number;
            text: () => Promise<string>;
        }) => {
            try {
                const url = response.url();
                if (response.status() !== 200) return;
                if (
                    !url.includes('/api/post/item_list') &&
                    !url.includes('/api/repost/item_list') &&
                    !url.includes('/api/user/detail')
                ) {
                    return;
                }
                const text = await response.text();
                if (!text || text.length < 100) return;
                if (!text.includes('itemList') && !text.includes('item_list')) return;
                const data = JSON.parse(text) as unknown;
                if (data && typeof data === 'object') captured.push(data as Record<string, unknown>);
            } catch {
                /* ignore */
            }
        };

        this.page.on('response', handleResponse);
        let strategy = 'none';
        try {
            const profileUrl = `${TIKTOK_WEB_BASE}/@${username.replace(/^@/, '')}`;
            this.log(`Chromium user videos: @${username}`);
            const waitPost = this.page
                .waitForResponse(
                    (r) =>
                        r.status() === 200 &&
                        (r.url().includes('/api/post/item_list') ||
                            r.url().includes('itemList')),
                    { timeout: 18_000 },
                )
                .catch(() => null);
            await this.page.goto(profileUrl, {
                waitUntil: 'domcontentloaded',
                timeout: 60_000,
            });
            await waitPost;
            await this.page.waitForTimeout(6000);
            await this.page.mouse.wheel(0, 2500);
            await this.page.waitForTimeout(4000);
            await this.page.mouse.wheel(0, 2500);
            await this.page.waitForTimeout(3500);

            // Also parse SSR rehydration for ItemModule / itemList
            const fromDom = await this.page.evaluate(() => {
                const g = globalThis as any;
                const el = g.document?.getElementById?.('__UNIVERSAL_DATA_FOR_REHYDRATION__');
                if (!el?.textContent) return null;
                try {
                    return JSON.parse(el.textContent);
                } catch {
                    return null;
                }
            });
            if (fromDom && typeof fromDom === 'object') {
                captured.push(fromDom as Record<string, unknown>);
            }
            if (captured.length) strategy = 'user_page_xhr';
        } finally {
            this.page.off('response', handleResponse);
        }

        const videos: TikTokVideo[] = [];
        const seen = new Set<string>();
        const walk = (obj: unknown, depth = 0) => {
            if (depth > 14 || videos.length >= limit || obj == null) return;
            if (Array.isArray(obj)) {
                for (const item of obj) {
                    if (item && typeof item === 'object' && ('id' in item || 'aweme_id' in item)) {
                        const v = parseItemList({ itemList: [item] }, {
                            limit: 1,
                            source: 'user_grid',
                        })[0];
                        if (v && !seen.has(v.id)) {
                            seen.add(v.id);
                            videos.push(v);
                        }
                    } else walk(item, depth + 1);
                    if (videos.length >= limit) return;
                }
                return;
            }
            if (typeof obj === 'object') {
                const rec = obj as Record<string, unknown>;
                if (Array.isArray(rec.itemList) || Array.isArray(rec.item_list)) {
                    for (const v of parseItemList(rec, { limit, source: 'user_grid' })) {
                        if (!seen.has(v.id)) {
                            seen.add(v.id);
                            videos.push(v);
                        }
                        if (videos.length >= limit) return;
                    }
                }
                for (const val of Object.values(rec)) walk(val, depth + 1);
            }
        };
        for (const payload of captured) walk(payload);

        this.log(`User @${username}: ${videos.length} video(s) strategy=${strategy}`);
        return { videos, strategy };
    }

    /**
     * Comments via Chromium: open video, intercept comment APIs, click panel,
     * in-page signed fetch, then walk rehydration / captured bodies for comment arrays.
     */
    async commentsViaXhr(
        videoUrl: string,
        videoId: string,
        limit = 30,
    ): Promise<{ comments: Array<Record<string, unknown>>; strategy: string }> {
        if (!this.page) throw new Error('Chromium signed session not started');
        const bodies: Record<string, unknown>[] = [];
        let lastFetchNote = '';

        const isCommentUrl = (url: string) =>
            url.includes('/api/comment/') ||
            url.includes('comment/list') ||
            url.includes('comment/aweme');

        const onResponse = async (response: {
            url: () => string;
            status: () => number;
            text: () => Promise<string>;
        }) => {
            try {
                const url = response.url();
                if (!isCommentUrl(url)) return;
                if (response.status() !== 200) {
                    lastFetchNote = `xhr_status=${response.status()}`;
                    return;
                }
                const text = await response.text();
                if (!text || text.length < 20) return;
                const data = JSON.parse(text) as unknown;
                if (data && typeof data === 'object') bodies.push(data as Record<string, unknown>);
            } catch {
                /* ignore */
            }
        };

        this.page.on('response', onResponse);
        let strategy = 'none';
        try {
            this.log(`Chromium comments: ${videoId}`);
            await this.page.goto(videoUrl, {
                waitUntil: 'domcontentloaded',
                timeout: 60_000,
            });
            await this.page.waitForTimeout(5000);

            // Open comments panel (desktop + mobile web selectors)
            const selectors = [
                '[data-e2e="comment-icon"]',
                '[data-e2e="browse-comment-icon"]',
                '[data-e2e="comment-level-1"]',
                'button[aria-label*="comment" i]',
                'div[class*="DivComment"]',
            ];
            for (const sel of selectors) {
                try {
                    const btn = this.page.locator(sel).first();
                    if ((await btn.count()) > 0 && (await btn.isVisible().catch(() => false))) {
                        await btn.click({ timeout: 2500 });
                        await this.page.waitForTimeout(4000);
                        break;
                    }
                } catch {
                    /* try next */
                }
            }
            await this.page.mouse.wheel(0, 1200);
            await this.page.waitForTimeout(2500);
            await this.page.mouse.wheel(0, 1200);
            await this.page.waitForTimeout(2500);

            // In-page fetch with browser signing surface
            const fetched = await this.page.evaluate(
                async ({ id, lim }: { id: string; lim: number }) => {
                    const g = globalThis as any;
                    const base: Record<string, string> = {
                        aid: '1988',
                        aweme_id: id,
                        count: String(Math.min(lim, 50)),
                        cursor: '0',
                        app_name: 'tiktok_web',
                        device_platform: 'web_pc',
                        channel: 'tiktok_web',
                        cookie_enabled: 'true',
                        from_page: 'video',
                        priority_region: 'US',
                        region: 'US',
                        webcast_language: 'en',
                    };
                    const qs = new URLSearchParams(base);
                    try {
                        const ac = g.byted_acrawler || g.window?.byted_acrawler;
                        if (ac?.frontierSign) {
                            const s = ac.frontierSign(qs.toString()) || {};
                            for (const [k, v] of Object.entries(s)) qs.set(k, String(v));
                        }
                    } catch {
                        /* ignore */
                    }
                    const cookie = String(g.document?.cookie || '');
                    const m = cookie.match(/(?:^|; )msToken=([^;]+)/);
                    if (m) qs.set('msToken', decodeURIComponent(m[1]));
                    try {
                        const r = await g.fetch(
                            `https://www.tiktok.com/api/comment/list/?${qs}`,
                            {
                                credentials: 'include',
                                headers: {
                                    Accept: 'application/json, text/plain, */*',
                                    Referer: g.location?.href || 'https://www.tiktok.com/',
                                },
                            },
                        );
                        const text = await r.text();
                        return {
                            status: r.status as number,
                            bytes: text.length as number,
                            text: text.slice(0, 500_000) as string,
                        };
                    } catch (e) {
                        return { status: 0, bytes: 0, text: '', error: String(e) };
                    }
                },
                { id: videoId, lim: limit },
            );
            lastFetchNote =
                `fetch_status=${fetched.status} bytes=${fetched.bytes}` +
                (fetched.error ? ` err=${fetched.error}` : '');
            if (fetched.text && fetched.text.length > 20) {
                try {
                    const data = JSON.parse(fetched.text) as Record<string, unknown>;
                    bodies.push(data);
                    if (!strategy || strategy === 'none') strategy = 'comment_fetch';
                } catch {
                    /* ignore */
                }
            }

            // Rehydration blob may embed comments for some locales
            try {
                const fromDom = await this.page.evaluate(() => {
                    const g = globalThis as any;
                    const el = g.document?.getElementById?.('__UNIVERSAL_DATA_FOR_REHYDRATION__');
                    if (!el?.textContent) return null;
                    try {
                        return JSON.parse(el.textContent);
                    } catch {
                        return null;
                    }
                });
                if (fromDom && typeof fromDom === 'object') {
                    bodies.push(fromDom as Record<string, unknown>);
                    if (strategy === 'none') strategy = 'comment_rehydration';
                }
            } catch {
                /* ignore */
            }

            // DOM scrape — guest web often returns empty comment/list API bodies
            if (!bodies.some((b) => Array.isArray(b.comments) && (b.comments as unknown[]).length)) {
                try {
                    const domComments = await this.page.evaluate((lim: number) => {
                        const g = globalThis as any;
                        const doc = g.document;
                        if (!doc) return [] as Array<Record<string, unknown>>;
                        const out: Array<Record<string, unknown>> = [];
                        const seen = new Set<string>();
                        const nodes = doc.querySelectorAll(
                            '[data-e2e="comment-level-1"], [data-e2e="comment-item"], [class*="CommentItem"], [class*="DivCommentItem"]',
                        );
                        for (const node of Array.from(nodes as Iterable<any>)) {
                            const textEl =
                                node.querySelector?.('[data-e2e="comment-level-1"]') ||
                                node.querySelector?.('span[data-e2e], p, span');
                            const text = String(
                                textEl?.textContent || node.textContent || '',
                            )
                                .replace(/\s+/g, ' ')
                                .trim();
                            if (!text || text.length < 2 || text.length > 2000) continue;
                            // Skip pure UI chrome
                            if (/^(reply|like|view|log in|sign up)/i.test(text)) continue;
                            const authorEl = node.querySelector?.(
                                'a[href*="/@"], [data-e2e="comment-username"]',
                            );
                            const href = String(authorEl?.getAttribute?.('href') || '');
                            const m = href.match(/\/@([^/?#]+)/);
                            const author = m?.[1] || String(authorEl?.textContent || '').trim() || null;
                            const key = `${author || ''}:${text.slice(0, 80)}`;
                            if (seen.has(key)) continue;
                            seen.add(key);
                            out.push({
                                cid: `dom_${out.length + 1}_${key.slice(0, 40)}`,
                                text,
                                user: author ? { unique_id: author } : {},
                                digg_count: 0,
                                create_time: null,
                                source: 'dom',
                            });
                            if (out.length >= lim) break;
                        }
                        return out;
                    }, limit);
                    if (domComments.length) {
                        bodies.push({ comments: domComments });
                        strategy = 'comment_dom';
                    }
                } catch {
                    /* ignore */
                }
            }

            if (bodies.length && strategy === 'none') strategy = 'comment_xhr';
        } finally {
            this.page.off('response', onResponse);
        }

        const comments: Array<Record<string, unknown>> = [];
        const seen = new Set<string>();
        const walk = (obj: unknown, depth = 0) => {
            if (depth > 12 || comments.length >= limit || obj == null) return;
            if (Array.isArray(obj)) {
                // Comment-like array: objects with cid/text or aweme_id+text
                if (
                    obj.length &&
                    typeof obj[0] === 'object' &&
                    obj[0] &&
                    ('cid' in (obj[0] as object) ||
                        'comment_language' in (obj[0] as object) ||
                        (('text' in (obj[0] as object) || 'content' in (obj[0] as object)) &&
                            ('user' in (obj[0] as object) || 'user_info' in (obj[0] as object))))
                ) {
                    for (const c of obj) {
                        if (!c || typeof c !== 'object') continue;
                        const rec = c as Record<string, unknown>;
                        const id = String(rec.cid ?? rec.id ?? rec.comment_id ?? '');
                        if (id && seen.has(id)) continue;
                        if (id) seen.add(id);
                        comments.push(rec);
                        if (comments.length >= limit) return;
                    }
                    return;
                }
                for (const x of obj) walk(x, depth + 1);
                return;
            }
            if (typeof obj === 'object') {
                const rec = obj as Record<string, unknown>;
                if (Array.isArray(rec.comments) || Array.isArray(rec.comment_list)) {
                    walk(rec.comments ?? rec.comment_list, depth + 1);
                }
                for (const v of Object.values(rec)) walk(v, depth + 1);
            }
        };
        for (const body of bodies) {
            // Prefer direct list keys first
            const list = (body.comments ?? body.comment_list) as unknown;
            if (Array.isArray(list)) walk(list, 0);
            if (comments.length < limit) walk(body, 0);
            if (comments.length >= limit) break;
        }

        if (!comments.length && lastFetchNote) {
            this.log(
                `Comments ${videoId}: empty (${lastFetchNote}) — guest comment API often returns empty body`,
            );
        }
        this.log(`Comments ${videoId}: ${comments.length} (strategy=${strategy})`);
        return { comments: comments.slice(0, limit), strategy };
    }

    /**
     * Open a video page to refresh related XHR + return live signed related URL if any.
     */
    async harvestRelated(
        videoUrl: string,
        limit = 16,
    ): Promise<{
        videos: TikTokVideo[];
        requestUrl: string | null;
        tokenMeta: Record<string, string>;
        bodyJson: Record<string, unknown> | null;
    }> {
        if (!this.page) throw new Error('Chromium signed session not started');
        const captured: Record<string, unknown>[] = [];
        let requestUrl: string | null = null;
        const tokenMeta: Record<string, string> = {};
        let bodyJson: Record<string, unknown> | null = null;

        const onResponse = async (response: {
            url: () => string;
            status: () => number;
            text: () => Promise<string>;
        }) => {
            try {
                const url = response.url();
                if (response.status() !== 200) return;
                if (!url.includes('/api/related/item_list')) return;
                requestUrl = url;
                try {
                    const u = new URL(url);
                    for (const k of ['msToken', 'X-Gnarly', 'X-Dynosaur', 'device_id', 'odinId']) {
                        const v = u.searchParams.get(k);
                        if (v) tokenMeta[k] = v;
                    }
                } catch {
                    /* ignore */
                }
                const text = await response.text();
                if (!text.includes('itemList') && !text.includes('item_list')) return;
                const data = JSON.parse(text) as unknown;
                if (data && typeof data === 'object') {
                    const rec = data as Record<string, unknown>;
                    captured.push(rec);
                    bodyJson = rec;
                }
            } catch {
                /* ignore */
            }
        };

        this.page.on('response', onResponse);
        try {
            const waitRelated = this.page
                .waitForResponse(
                    (r) => r.status() === 200 && r.url().includes('/api/related/item_list'),
                    { timeout: 20_000 },
                )
                .catch(() => null);
            await this.page.goto(videoUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
            await waitRelated;
            await this.page.waitForTimeout(5000);
            await this.page.mouse.wheel(0, 1600);
            await this.page.waitForTimeout(3500);
        } finally {
            this.page.off('response', onResponse);
        }

        const videos: TikTokVideo[] = [];
        const seen = new Set<string>();
        for (const payload of captured) {
            for (const v of parseItemList(payload, { limit, source: 'chromium_xhr' })) {
                if (seen.has(v.id)) continue;
                seen.add(v.id);
                videos.push(v);
            }
        }
        this.log(`Related XHR: ${videos.length} video(s), url=${requestUrl ? 'yes' : 'no'}`);
        return { videos, requestUrl, tokenMeta, bodyJson };
    }

    async close(): Promise<void> {
        this.open = false;
        try {
            await this.context?.close();
        } catch {
            /* ignore */
        }
        try {
            await this.browser?.close();
        } catch {
            /* ignore */
        }
        this.page = null;
        this.context = null;
        this.browser = null;
    }
}

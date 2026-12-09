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
     * Comments via DOM-first approach.
     * Opens the video page, opens the comment panel, and extracts comment rows
     * from the rendered DOM (author, text, likes, date, replies).
     */
    async commentsViaXhr(
        videoUrl: string,
        videoId: string,
        limit = 30,
    ): Promise<{ comments: Array<Record<string, unknown>>; strategy: string }> {
        if (!this.context) throw new Error('Chromium signed session not started');
        const page = await this.context.newPage();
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

        page.on('response', onResponse);
        let strategy = 'none';
        try {
            this.log(`Comments: ${videoId}`);
            await page.goto(videoUrl, {
                waitUntil: 'domcontentloaded',
                timeout: 30_000,
            }).catch(() => {});
            await page.waitForTimeout(4000);

            // Wait for the page (and comment button) to be ready.
            try {
                await page.waitForSelector(
                    '[data-e2e="comment-icon"], [data-e2e="comment-level-1"]',
                    { timeout: 8_000 },
                );
            } catch { /* continue */ }

            const selectors = [
                '[data-e2e="comment-icon"]',
                '[data-e2e="browse-comment-icon"]',
                'button[aria-label*="comment" i]',
                'div[class*="DivComment"]',
            ];
            for (const sel of selectors) {
                try {
                    const btn = page.locator(sel).first();
                    if ((await btn.count()) > 0 && (await btn.isVisible().catch(() => false))) {
                        await btn.click({ timeout: 2000 });
                        await page.waitForTimeout(2000);
                        break;
                    }
                } catch { /* try next */ }
            }

            try {
                await page.waitForSelector('[data-e2e="comment-level-1"]', { timeout: 10_000 });
            } catch { /* no comments */ }

            // Scroll the page to lazy-load more comments, then DOM-extract.
            const extractDomComments = (): Promise<Array<Record<string, unknown>>> =>
                page.evaluate(() => {
                    const g = globalThis as any;
                    const doc = g.document;
                    if (!doc) return [] as Array<Record<string, unknown>>;
                    const out: Array<Record<string, unknown>> = [];
                    const seen = new Set<string>();
const spans = doc.querySelectorAll('[data-e2e="comment-level-1"]');
                     for (const sp of Array.from(spans)) {
                             const span: any = sp;
                           const text = (span.textContent || '').replace(/\s+/g, ' ').trim();
                        if (!text) continue;
                        let node: any = span.parentElement;
                        let row: any = span;
                        for (let i = 0; i < 10 && node; i++) {
                            if (
                                node.querySelector &&
                                node.querySelector('[data-e2e="comment-username-1"]')
                            ) {
                                row = node;
                                break;
                            }
                            node = node.parentElement;
                        }
                        const userEl = row.querySelector
                            ? row.querySelector('[data-e2e="comment-username-1"]')
                            : null;
                        let author: string | null = null;
                        const a = userEl ? userEl.querySelector('a[href*="/@"]') : null;
                        if (a) {
                            const m = (a.getAttribute('href') || '').match(/\/@([^/?#]+)/);
                            if (m) author = m[1];
                        }
                        if (!author && userEl) {
                            author =
                                ((userEl.textContent || '').replace(/\s+/g, ' ').trim().split(/\s+/)[0]) ||
                                null;
                        }
                        const likeEl = row.querySelector
                            ? row.querySelector(
                                  '[class*="DivLikeContainer"] span, [data-e2e="comment-like-count"]',
                              )
                            : null;
                        let digg = 0;
                        const dm = (likeEl ? likeEl.textContent || '' : '')
                            .trim()
                            .toUpperCase()
                            .match(/([\d.]+)\s*([KM])?/);
                        if (dm) {
                            digg = parseFloat(dm[1]);
                            if (dm[2] === 'K') digg *= 1000;
                            else if (dm[2] === 'M') digg *= 1_000_000;
                            digg = Math.trunc(digg);
                        }
                        const replyEl = row.querySelector
                            ? row.querySelector('[data-e2e="comment-reply-1"]')
                            : null;
                        const replyText = replyEl ? (replyEl.textContent || '') : '';
                        const repMatch = replyText.match(/(\d[\d,]*)\s*repl/i);
                        const replyCount = repMatch
                            ? parseInt(repMatch[1].replace(/,/g, ''), 10)
                            : 0;
                        const subEl = row.querySelector
                            ? row.querySelector('[class*="DivCommentSubConte"]')
                            : null;
                        const dateText = subEl
                            ? (subEl.querySelector('span')?.textContent || subEl.textContent || '')
                            : '';
                        let create: number | null = null;
                        const iso = (dateText || '').trim().match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
                        if (iso) {
                            const ms = Date.parse(
                                `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`,
                            );
                            if (Number.isFinite(ms)) create = Math.floor(ms / 1000);
                        }
                        const key = `${author || ''}:${text.slice(0, 80)}`;
                        if (seen.has(key)) continue;
                        seen.add(key);
                        out.push({
                            cid: `dom_${out.length}_${(author || 'x').slice(0, 12)}_${text.slice(0, 16)}`,
                            text,
                            user: { unique_id: author || '' },
                            digg_count: digg,
                            reply_comment_total: replyCount,
                            create_time: create,
                            source: 'dom',
                        });
                    }
                    return out;
                });

let dom = await extractDomComments();
               for (let i = 0; i < 10 && dom.length < limit; i++) {
                 await page.mouse.wheel(0, 700);
               await page.waitForTimeout(1500);
               const more = await extractDomComments();
               if (more.length > dom.length) dom = more;
               else break;
           }

if (dom.length) {
                 bodies.push({ comments: dom });
                 strategy = 'comment_dom';
                 this.log(`Comments ${videoId}: ${dom.length}`);
             } else {
                 lastFetchNote = lastFetchNote || 'no comments';
                 this.log(`Comments ${videoId}: empty (${lastFetchNote})`);
             }
        } finally {
            page.off('response', onResponse);
            await page.close().catch(() => undefined);
        }

        const comments: Array<Record<string, unknown>> = [];
        const seen = new Set<string>();
        const walk = (obj: unknown, depth = 0) => {
            if (depth > 12 || comments.length >= limit || obj == null) return;
            if (Array.isArray(obj)) {
                if (
                    obj.length &&
                    typeof obj[0] === 'object' &&
                    obj[0] &&
                    ('cid' in (obj[0] as object) ||
                        ('text' in (obj[0] as object) && 'user' in (obj[0] as object)))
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

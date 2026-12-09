/**
 * Pure-HTTP TikTok client — browserless by default.
 * Ported from Video Studio client.py + http_signed.py patterns.
 *
 * Signing path:
 *   - Always attach session crumbs (msToken, device_id, odinId, cookies)
 *   - Prefer live X-Gnarly / X-Dynosaur when very fresh (from XHR harvest)
 *   - Always compute X-Bogus for the final query string
 */

import { gotScraping, type OptionsInit } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import {
    DEFAULT_TIMEOUT_MS,
    DEFAULT_UA,
    TIKTOK_WEB_BASE,
} from './constants.js';
import {
    loadSession,
    deviceIds,
    sessionIsReusable,
    type TikTokSession,
} from './sessionStore.js';
import { signQueryParams } from './xbogus.js';

export class TikTokApiError extends Error {
    constructor(
        message: string,
        public readonly path: string = '',
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'TikTokApiError';
    }
}

export interface TikTokClientOptions {
    getProxyUrl?: () => Promise<string | undefined>;
    region?: string;
    timeoutMs?: number;
    maxRetries?: number;
    log?: (message: string) => void;
    stickyProxyUrl?: string;
}

function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}

export class TikTokClient {
    private getProxyUrl?: () => Promise<string | undefined>;
    private readonly timeoutMs: number;
    private readonly maxRetries: number;
    private readonly log?: (message: string) => void;
    private stickyProxyUrl?: string;
    private region: string;
    private cookieJar = new CookieJar();
    private warmed = false;
    private session: TikTokSession | null;
    /** When true, next signed calls attach fresh Gnarly even beyond 2 min window once. */
    private forceAttachGnarly = false;

    constructor(options: TikTokClientOptions = {}) {
        this.getProxyUrl = options.getProxyUrl;
        this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
        this.maxRetries = options.maxRetries ?? 3;
        this.log = options.log;
        this.stickyProxyUrl = options.stickyProxyUrl;
        this.region = (options.region ?? 'US').toUpperCase();
        this.session = loadSession();
    }

    setRegion(region: string): void {
        this.region = region.toUpperCase();
    }

    getRegion(): string {
        return this.region;
    }

    getSession(): TikTokSession | null {
        return this.session;
    }

    setSession(session: TikTokSession | null): void {
        this.session = session;
    }

    /** Bind sticky egress used for the active token session. */
    setStickyProxyUrl(url: string | undefined): void {
        this.stickyProxyUrl = url;
    }

    setGetProxyUrl(fn: (() => Promise<string | undefined>) | undefined): void {
        this.getProxyUrl = fn;
    }

    /** Reset cookie jar (e.g. after IP rotation before re-applying new XHR cookies). */
    resetCookieJar(): void {
        this.cookieJar = new CookieJar();
        this.warmed = false;
    }

    /**
     * Apply XHR-harvested tokens into this client for pure-HTTP reuse:
     * cookies → jar, device ids / msToken / Gnarly → session.
     */
    async applyXhrSession(
        session: TikTokSession,
        options?: { forceGnarly?: boolean; resetJar?: boolean },
    ): Promise<void> {
        if (options?.resetJar !== false) {
            this.resetCookieJar();
        }
        this.session = {
            ...(this.session ?? {}),
            ...session,
            saved_at: session.saved_at ?? Date.now() / 1000,
        };
        this.forceAttachGnarly = options?.forceGnarly !== false;
        this.warmed = true; // cookies from browser already warm the domain

        const cookies = session.cookies ?? {};
        for (const [name, value] of Object.entries(cookies)) {
            if (!name || value == null) continue;
            const raw = String(value);
            // Prefer raw cookie values (already decoded from Playwright)
            try {
                await this.cookieJar.setCookie(
                    `${name}=${raw}; Domain=.tiktok.com; Path=/`,
                    TIKTOK_WEB_BASE,
                );
            } catch {
                try {
                    await this.cookieJar.setCookie(
                        `${name}=${encodeURIComponent(raw)}; Domain=.tiktok.com; Path=/`,
                        TIKTOK_WEB_BASE,
                    );
                } catch {
                    /* skip bad cookie */
                }
            }
        }

        this.log?.(
            `HTTP client primed from XHR: msToken=${session.ms_token || session.msToken ? 'yes' : 'no'}, ` +
                `device=${session.device_id ? 'yes' : 'no'}, gnarly=${session.x_gnarly ? 'yes' : 'no'}, ` +
                `cookies=${Object.keys(cookies).length}`,
        );
    }

    /** Base web fingerprint params (same shape as Video Studio http_signed). */
    baseParams(
        extra: Record<string, string | number | boolean | undefined> = {},
    ): Record<string, string | number | boolean> {
        const { deviceId, odinId } = deviceIds(this.session);
        const now = Math.floor(Date.now() / 1000);

        // Merge stable fingerprint fields from last XHR template when present
        const template = (this.session?.query_template ?? {}) as Record<string, string>;
        const fromTemplate: Record<string, string | number | boolean> = {};
        for (const key of [
            'browser_version',
            'browser_platform',
            'screen_width',
            'screen_height',
            'tz_name',
            'channel',
            'app_name',
            'device_platform',
            'webcast_language',
            'app_language',
            'browser_language',
            'browser_name',
            'os',
        ] as const) {
            if (template[key]) fromTemplate[key] = template[key];
        }

        const merged: Record<string, string | number | boolean> = {
            WebIdLastTime: template.WebIdLastTime ? Number(template.WebIdLastTime) || now : now,
            aid: 1988,
            app_language: 'en',
            app_name: 'tiktok_web',
            browser_language: 'en-US',
            browser_name: 'Mozilla',
            browser_online: 'true',
            browser_platform: 'Win32',
            browser_version:
                '5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            channel: 'tiktok_web',
            cookie_enabled: 'true',
            data_collection_enabled: 'false',
            device_platform: 'web_pc',
            focus_state: 'true',
            history_len: 3,
            is_fullscreen: 'false',
            is_page_visible: 'true',
            os: 'windows',
            priority_region: this.region,
            region: this.region,
            screen_height: 900,
            screen_width: 1365,
            tz_name: 'America/New_York',
            user_is_login: 'false',
            webcast_language: 'en',
            ...fromTemplate,
            ...extra,
        };
        // Always pin resolved device ids (caller extra can override before this)
        merged.device_id = (extra.device_id as string) || deviceId;
        merged.odinId = (extra.odinId as string) || odinId;
        return merged;
    }

    private async resolveProxy(): Promise<string | undefined> {
        if (this.stickyProxyUrl) return this.stickyProxyUrl;
        if (this.getProxyUrl) return this.getProxyUrl();
        return undefined;
    }

    private defaultHeaders(referer?: string): Record<string, string> {
        return {
            'User-Agent': DEFAULT_UA,
            Accept: '*/*',
            'Accept-Language': 'en-US,en;q=0.9',
            Referer: referer || `${TIKTOK_WEB_BASE}/`,
            Origin: TIKTOK_WEB_BASE,
        };
    }

    async warm(): Promise<Record<string, string>> {
        try {
            await this.requestText(`${TIKTOK_WEB_BASE}/`, {
                headers: {
                    ...this.defaultHeaders(),
                    Accept: 'text/html,application/xhtml+xml',
                },
            });
            this.warmed = true;
        } catch (err) {
            this.log?.(`TikTok warm failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        return {};
    }

    /** Build signed query params for item APIs. */
    buildSignedParams(
        params: Record<string, string | number | boolean | null | undefined>,
    ): Record<string, string> {
        const out: Record<string, string | number | boolean | null | undefined> = { ...params };

        const ms = this.session?.ms_token || this.session?.msToken;
        if (ms && !out.msToken) out.msToken = ms;

        const attachGnarly =
            this.forceAttachGnarly || (this.session != null && sessionIsReusable(this.session));
        if (attachGnarly && this.session) {
            if (this.session.x_gnarly && !out['X-Gnarly']) {
                out['X-Gnarly'] = this.session.x_gnarly;
            }
            if (this.session.x_dynosaur && !out['X-Dynosaur']) {
                out['X-Dynosaur'] = this.session.x_dynosaur;
            }
            // One-shot: clear force flag after first attach so we don't spam dead gnarly forever
            this.forceAttachGnarly = false;
        }

        return signQueryParams(out, DEFAULT_UA);
    }

    async getJson(
        path: string,
        options: {
            params?: Record<string, string | number | boolean | null | undefined>;
            referer?: string;
            sign?: boolean;
            maxRetries?: number;
            /** Skip X-Bogus regeneration; use params as-is (for exact XHR replay experiments). */
            rawParams?: boolean;
        } = {},
    ): Promise<Record<string, unknown>> {
        if (!this.warmed) await this.warm();

        let params: Record<string, string | number | boolean | null | undefined> = {
            ...(options.params ?? {}),
        };
        if (options.sign && !options.rawParams) {
            params = this.buildSignedParams(params);
        } else if (options.sign && options.rawParams) {
            // still ensure string map with optional X-Bogus from harvest
            const signed = this.buildSignedParams(params);
            params = signed;
        }

        const url = path.startsWith('http') ? path : `${TIKTOK_WEB_BASE}${path}`;
        const maxRetries = options.maxRetries ?? this.maxRetries;
        let lastError: Error | null = null;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                const proxyUrl = await this.resolveProxy();
                const searchParams: Record<string, string | number | boolean> = {};
                for (const [k, v] of Object.entries(params)) {
                    if (v === null || v === undefined || v === false) continue;
                    searchParams[k] = v === true ? 'true' : (v as string | number);
                }

                const gotOptions: OptionsInit = {
                    url,
                    searchParams,
                    headers: this.defaultHeaders(options.referer),
                    cookieJar: this.cookieJar,
                    timeout: { request: this.timeoutMs },
                    retry: { limit: 0 },
                    throwHttpErrors: false,
                    responseType: 'text',
                    http2: false,
                };
                if (proxyUrl) gotOptions.proxyUrl = proxyUrl;

                const response = await gotScraping(gotOptions);
                const status = response.statusCode;
                const body = typeof response.body === 'string' ? response.body : '';

                if ([429, 500, 502, 503, 504].includes(status)) {
                    throw new TikTokApiError(`Retryable HTTP ${status}`, path, status, true);
                }
                if (status >= 400) {
                    throw new TikTokApiError(`HTTP ${status}: ${body.slice(0, 200)}`, path, status);
                }
                if (!body.trim()) return {};

                try {
                    const data = JSON.parse(body) as unknown;
                    if (data && typeof data === 'object' && !Array.isArray(data)) {
                        return data as Record<string, unknown>;
                    }
                    return { data };
                } catch {
                    throw new TikTokApiError(`Invalid JSON: ${body.slice(0, 160)}`, path, status);
                }
            } catch (err) {
                lastError = err instanceof Error ? err : new Error(String(err));
                const retryable = err instanceof TikTokApiError ? err.retryable : true;
                if (!retryable || attempt >= maxRetries) throw lastError;
                this.log?.(
                    `TikTok retry ${attempt}/${maxRetries} for ${path}: ${lastError.message}`,
                );
                await sleep(400 * attempt);
            }
        }
        throw lastError ?? new TikTokApiError('request failed', path);
    }

    async getHtml(url: string, referer?: string): Promise<string> {
        if (!this.warmed) await this.warm();
        return this.requestText(url, {
            headers: {
                ...this.defaultHeaders(referer),
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            },
        });
    }

    /**
     * Replay a fully signed absolute URL exactly as captured from XHR
     * (no re-signing). Used to prove tokens work over pure HTTP.
     */
    async getJsonExactUrl(
        absoluteUrl: string,
        options: { referer?: string; maxRetries?: number } = {},
    ): Promise<Record<string, unknown>> {
        const maxRetries = options.maxRetries ?? 2;
        let lastError: Error | null = null;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                const proxyUrl = await this.resolveProxy();
                const gotOptions: OptionsInit = {
                    url: absoluteUrl,
                    headers: this.defaultHeaders(options.referer),
                    cookieJar: this.cookieJar,
                    timeout: { request: this.timeoutMs },
                    retry: { limit: 0 },
                    throwHttpErrors: false,
                    responseType: 'text',
                    http2: false,
                };
                if (proxyUrl) gotOptions.proxyUrl = proxyUrl;

                const response = await gotScraping(gotOptions);
                const status = response.statusCode;
                const body = typeof response.body === 'string' ? response.body : '';

                if ([429, 500, 502, 503, 504].includes(status)) {
                    throw new TikTokApiError(`Retryable HTTP ${status}`, absoluteUrl, status, true);
                }
                if (status >= 400) {
                    throw new TikTokApiError(`HTTP ${status}: ${body.slice(0, 200)}`, absoluteUrl, status);
                }
                if (!body.trim()) return {};

                try {
                    const data = JSON.parse(body) as unknown;
                    if (data && typeof data === 'object' && !Array.isArray(data)) {
                        return data as Record<string, unknown>;
                    }
                    return { data };
                } catch {
                    throw new TikTokApiError(`Invalid JSON: ${body.slice(0, 160)}`, absoluteUrl, status);
                }
            } catch (err) {
                lastError = err instanceof Error ? err : new Error(String(err));
                const retryable = err instanceof TikTokApiError ? err.retryable : true;
                if (!retryable || attempt >= maxRetries) throw lastError;
                await sleep(300 * attempt);
            }
        }
        throw lastError ?? new TikTokApiError('request failed', absoluteUrl);
    }

    private async requestText(
        url: string,
        options: { headers?: Record<string, string> } = {},
    ): Promise<string> {
        const proxyUrl = await this.resolveProxy();
        const gotOptions: OptionsInit = {
            url,
            headers: options.headers ?? this.defaultHeaders(),
            cookieJar: this.cookieJar,
            timeout: { request: this.timeoutMs },
            retry: { limit: 1 },
            throwHttpErrors: false,
            responseType: 'text',
            http2: false,
            followRedirect: true,
        };
        if (proxyUrl) gotOptions.proxyUrl = proxyUrl;

        const response = await gotScraping(gotOptions);
        if (response.statusCode >= 400) {
            throw new TikTokApiError(
                `HTTP ${response.statusCode}`,
                url,
                response.statusCode,
                response.statusCode >= 500 || response.statusCode === 429,
            );
        }
        return typeof response.body === 'string' ? response.body : '';
    }
}

export function payloadHasItems(data: Record<string, unknown>): boolean {
    if (!data || !Object.keys(data).length) return false;
    const items = data.itemList ?? data.item_list ?? data.data;
    if (Array.isArray(items) && items.length > 0) return true;
    const status = data.status_code ?? data.statusCode;
    if (status != null && status !== 0 && status !== '0' && !items) return false;
    return false;
}

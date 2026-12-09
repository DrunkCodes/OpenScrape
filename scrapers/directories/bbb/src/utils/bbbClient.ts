/**
 * BBB search/list collection core — lightweight catalog extraction with
 * session reuse. Never logs raw errors: callers present sanitized,
 * user-facing messages only.
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';
import type { MarketRegion } from '../types.js';

const BASE = 'https://www.bbb.org';

/** Hard ceiling for any single directory request. */
const REQUEST_TIMEOUT_MS = 30_000;

const REGION_COUNTRY: Record<MarketRegion, string> = { US: 'USA', CA: 'CAN' };

const SORT_MAP: Record<string, string> = {
    relevance: 'Relevance',
    distance: 'Distance',
    rating: 'Rating',
    a_to_z: 'AToZ',
    z_to_a: 'ZToA',
};

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

interface BbbClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

export interface FetchResult {
    ok: boolean;
    status: number;
    body: string;
}

export interface SearchPageResult {
    results: Record<string, unknown>[];
    page: number;
    totalPages: number;
    totalResults: number;
}

function parseSetCookies(raw: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const cookie of raw) {
        const first = cookie.split(';')[0]?.trim() ?? '';
        const eq = first.indexOf('=');
        if (eq > 0) out[first.slice(0, eq)] = first.slice(eq + 1);
    }
    return out;
}

/**
 * Extract the embedded directory page-state object. Quote-aware, brace-depth
 * scanning keeps nested objects intact.
 */
export function extractStateObject(body: string, marker = 'window.__PRELOADED_STATE__'): Record<string, unknown> | null {
    const idx = body.indexOf(marker);
    if (idx < 0) return null;
    const eq = body.indexOf('=', idx);
    const start = body.indexOf('{', eq >= 0 ? eq : idx);
    if (start < 0) return null;

    let depth = 0;
    let end = start;
    let inStr = false;
    let esc = false;
    for (let i = start; i < body.length; i++) {
        const c = body[i];
        if (inStr) {
            if (esc) esc = false;
            else if (c === '\\') esc = true;
            else if (c === '"') inStr = false;
            continue;
        }
        if (c === '"') inStr = true;
        else if (c === '{') depth++;
        else if (c === '}') {
            depth--;
            if (depth === 0) {
                end = i + 1;
                break;
            }
        }
    }
    if (end <= start) return null;
    try {
        return JSON.parse(body.slice(start, end)) as Record<string, unknown>;
    } catch {
        return null;
    }
}

export class BbbClient {
    private getProxyUrl: () => Promise<string | undefined>;
    private log: (message: string) => void;
    private cookies: Record<string, string> = {};
    private warmedUp = false;

    constructor(opts: BbbClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    private buildHeaders(referer?: string): Record<string, string> {
        const headers: Record<string, string> = {
            'User-Agent': BROWSERS[Math.floor(Math.random() * BROWSERS.length)],
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            'Accept-Encoding': 'gzip, deflate, br',
            Connection: 'keep-alive',
            'Upgrade-Insecure-Requests': '1',
            'Sec-Fetch-Dest': 'document',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Site': referer ? 'same-origin' : 'none',
            'Sec-Fetch-User': '?1',
        };
        if (referer) headers.Referer = referer;
        const cookieStr = Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
        if (cookieStr) headers.Cookie = cookieStr;
        return headers;
    }

    async fetchUrl(url: string, referer?: string): Promise<FetchResult> {
        const dispatcher = await this.getProxyUrl()
            .then((proxyUrl) => (proxyUrl ? new ProxyAgent(proxyUrl) : undefined))
            .catch(() => undefined);

        try {
            const resp = await undiciFetch(url, {
                headers: this.buildHeaders(referer),
                dispatcher,
                redirect: 'follow',
                // A stalled proxy connection must never hang the whole run.
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            });
            const setCookie = resp.headers.getSetCookie?.() ?? [];
            Object.assign(this.cookies, parseSetCookies(setCookie));
            const body = await resp.text();
            return { ok: resp.ok, status: resp.status, body };
        } catch {
            // Deliberately swallow the raw error (it can leak the target URL or
            // connection details). Callers see a clean failure via ok/status.
            return { ok: false, status: 0, body: '' };
        }
    }

    /** Establish a session once; all features reuse it. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log('Establishing a fresh session…');
        const result = await this.fetchUrl(`${BASE}/`);
        if (result.ok) {
            this.log('Session ready');
            this.warmedUp = true;
        } else {
            this.log('Session warm-up was inconclusive — proceeding anyway');
        }
    }

    /** Fetch one page of business search results. */
    async searchBusinesses(
        keyword: string,
        location: string,
        options: { page?: number; region?: MarketRegion; sort?: string } = {},
    ): Promise<SearchPageResult | null> {
        const region = options.region ?? 'US';
        const params = new URLSearchParams({
            find_country: REGION_COUNTRY[region],
            find_loc: location,
            find_text: keyword,
        });
        if (options.sort && SORT_MAP[options.sort]) params.set('sort', SORT_MAP[options.sort]);
        if (options.page && options.page > 1) params.set('page', String(options.page));

        const url = `${BASE}/search?${params.toString()}`;
        const result = await this.fetchUrl(url, BASE);
        if (!result.ok) return null;
        const state = extractStateObject(result.body);
        if (!state) return null;
        const searchResult = state.searchResult as Record<string, unknown> | undefined;
        if (!searchResult) return null;
        const results = Array.isArray(searchResult.results) ? (searchResult.results as Record<string, unknown>[]) : [];
        return {
            results,
            page: Number(searchResult.page) || options.page || 1,
            totalPages: Number(searchResult.totalPages) || 1,
            totalResults: Number(searchResult.totalResults) || 0,
        };
    }
}

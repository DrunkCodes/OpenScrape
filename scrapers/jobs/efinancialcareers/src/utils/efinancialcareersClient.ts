/**
 * eFinancialCareers collection core — lightweight stateless document
 * fetching over a rotating connection pool. Never logs raw errors:
 * callers present sanitized, user-facing messages only.
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';
import type { MarketConfig } from '../types.js';

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

const ACCEPT_LANGUAGE: Record<string, string> = {
    GB: 'en-GB,en;q=0.9',
    US: 'en-US,en;q=0.9',
};

interface EfinancialcareersClientOptions {
    market: MarketConfig;
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

export interface FetchResult {
    ok: boolean;
    status: number;
    body: string;
}

/** Turn free text into a site search-path slug. */
export function slugify(value: string): string {
    return value
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 80);
}

/** Keyword search path, e.g. /jobs/analyst or /jobs/analyst-in-london. */
export function searchPath(keyword: string, location?: string): string {
    const kw = slugify(keyword) || 'all-jobs';
    const loc = location?.trim() ? slugify(location.trim()) : '';
    return loc && loc !== 'all-jobs' ? `/jobs/${kw}-in-${loc}` : `/jobs/${kw}`;
}

/** Company hiring-activity path, e.g. /jobs/at-citi. */
export function companyPath(company: string): string {
    return `/jobs/at-${slugify(company) || 'all'}`;
}

/** Bare numeric IDs resolve through a slug-agnostic detail path. */
export function detailPathForId(jobId: string): string {
    return `/jobs-x.id${jobId}`;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export class EfinancialcareersClient {
    private readonly market: MarketConfig;
    private readonly getProxyUrl: () => Promise<string | undefined>;
    private readonly log: (message: string) => void;
    private warmedUp = false;

    constructor(opts: EfinancialcareersClientOptions) {
        this.market = opts.market;
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    baseUrl(): string {
        return `https://${this.market.host}`;
    }

    private pickBrowser(): string {
        return BROWSERS[Math.floor(Math.random() * BROWSERS.length)];
    }

    private buildHeaders(referer?: string): Record<string, string> {
        return {
            'User-Agent': this.pickBrowser(),
            'Accept-Language': ACCEPT_LANGUAGE[this.market.countryCode] ?? 'en-US,en;q=0.9',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
            'Accept-Encoding': 'gzip, deflate, br, zstd',
            Connection: 'keep-alive',
            'Upgrade-Insecure-Requests': '1',
            'Sec-Fetch-Dest': 'document',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Site': 'same-origin',
            'Sec-Fetch-User': '?1',
            'Cache-Control': 'max-age=0',
            'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
            'sec-ch-ua-mobile': '?0',
            'sec-ch-ua-platform': '"Windows"',
            ...(referer ? { Referer: referer } : {}),
        };
    }

    private async rawFetch(url: string, referer?: string): Promise<FetchResult> {
        const dispatcher = await this.getProxyUrl()
            .then((proxyUrl) => (proxyUrl ? new ProxyAgent(proxyUrl) : undefined))
            .catch(() => undefined);

        try {
            const resp = await undiciFetch(url, {
                method: 'GET',
                headers: this.buildHeaders(referer),
                dispatcher,
                redirect: 'follow',
            } as Parameters<typeof undiciFetch>[1]);
            const body = await resp.text().catch(() => '');
            return { ok: resp.ok, status: resp.status, body };
        } catch {
            // Deliberately swallow the raw error (it can leak connection details).
            return { ok: false, status: 0, body: '' };
        }
    }

    private async getWithRetry(url: string, referer?: string, attempts = 3): Promise<FetchResult> {
        let last: FetchResult = { ok: false, status: 0, body: '' };
        for (let attempt = 1; attempt <= attempts; attempt += 1) {
            last = await this.rawFetch(url, referer);
            if (last.ok) return last;
            if (last.status === 404) return last;
            if (attempt < attempts) await sleep(800 * attempt + Math.floor(Math.random() * 400));
        }
        return last;
    }

    /** Warm up: establish that the market responds before collecting. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log('Establishing a fresh session…');
        const result = await this.getWithRetry(`${this.baseUrl()}/jobs`, this.baseUrl(), 2);
        if (result.ok) {
            this.log('Session ready');
            this.warmedUp = true;
        } else {
            this.log('Session warm-up was inconclusive — proceeding anyway');
        }
    }

    /** Fetch one search-results document for a keyword/location path + page. */
    async fetchSearchPage(path: string, page: number): Promise<string | null> {
        const url = `${this.baseUrl()}${path}${page > 1 ? `?page=${page}` : ''}`;
        const res = await this.getWithRetry(url, `${this.baseUrl()}/jobs`);
        if (!res.ok || !res.body) return null;
        return res.body;
    }

    /** Fetch a single job detail document by numeric job ID. */
    async fetchJobDetail(jobId: string): Promise<string | null> {
        const url = `${this.baseUrl()}${detailPathForId(jobId)}`;
        const res = await this.getWithRetry(url, `${this.baseUrl()}/jobs`);
        if (!res.ok || !res.body) return null;
        return res.body;
    }

    /** Fetch any absolute eFinancialCareers URL (detail pages, search pages). */
    async fetchAbsoluteUrl(url: string): Promise<string | null> {
        const res = await this.getWithRetry(url, this.baseUrl());
        if (!res.ok || !res.body) return null;
        return res.body;
    }
}

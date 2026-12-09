/**
 * JobServe collection core — lightweight session reuse, cookie handling,
 * and layered fallbacks. Never logs raw errors: callers present
 * sanitized, user-facing messages only.
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';

const BASE = 'https://www.jobserve.com';

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

interface JobserveClientOptions {
    market: string;
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

export interface FetchResult {
    ok: boolean;
    status: number;
    body: string;
    location?: string;
}

export interface SearchParams {
    keywords: string;
    title?: string;
    location?: string;
    jobType?: 'any' | 'permanent' | 'contract';
    daysBack?: string;
    radiusMiles?: number;
    remoteOnly?: boolean;
}

export interface StartedSearch {
    shid: string;
    totalJobs: number;
    html: string;
}

const JOB_TYPE_VALUES: Record<string, string> = {
    any: '15',
    permanent: '1',
    contract: '2',
};

const VALID_RADII = [1, 5, 10, 15, 25, 50, 75, 100];

function snapRadius(miles: number): string {
    let best = VALID_RADII[0];
    for (const r of VALID_RADII) {
        if (Math.abs(r - miles) < Math.abs(best - miles)) best = r;
    }
    return String(best);
}

function parseSetCookies(raw: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const cookie of raw) {
        const first = cookie.split(';')[0]?.trim() ?? '';
        const eq = first.indexOf('=');
        if (eq > 0) {
            out[first.slice(0, eq)] = first.slice(eq + 1);
        }
    }
    return out;
}

function hiddenValue(html: string, name: string): string {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = html.match(new RegExp(`name="${escaped}"[^>]*value="([^"]*)"`));
    return m ? m[1] : '';
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export class JobserveClient {
    private readonly market: string;
    private readonly getProxyUrl: () => Promise<string | undefined>;
    private readonly log: (message: string) => void;
    private cookies: Record<string, string> = {};
    private warmedUp = false;

    constructor(opts: JobserveClientOptions) {
        this.market = opts.market;
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    private searchFormUrl(): string {
        return `${BASE}/${this.market}/JobSearch.aspx`;
    }

    private pickBrowser(): string {
        return BROWSERS[Math.floor(Math.random() * BROWSERS.length)];
    }

    private buildHeaders(referer?: string, isPost = false): Record<string, string> {
        const headers: Record<string, string> = {
            'User-Agent': this.pickBrowser(),
            'Accept-Language': 'en-US,en;q=0.9',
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
        };
        if (isPost) {
            headers['Content-Type'] = 'application/x-www-form-urlencoded';
        }
        if (referer) {
            headers['Referer'] = referer;
        }
        const cookieStr = Object.entries(this.cookies)
            .map(([k, v]) => `${k}=${v}`)
            .join('; ');
        if (cookieStr) {
            headers['Cookie'] = cookieStr;
        }
        return headers;
    }

    private async rawFetch(url: string, init: { method?: string; body?: string; referer?: string; follow?: boolean }): Promise<FetchResult> {
        const dispatcher = await this.getProxyUrl()
            .then((proxyUrl) => (proxyUrl ? new ProxyAgent(proxyUrl) : undefined))
            .catch(() => undefined);

        const headers = this.buildHeaders(init.referer, init.method === 'POST');
        try {
            const resp = await undiciFetch(url, {
                method: init.method ?? 'GET',
                headers,
                body: init.body,
                dispatcher,
                redirect: init.follow === false ? 'manual' : 'follow',
            } as Parameters<typeof undiciFetch>[1]);

            const setCookie = resp.headers.getSetCookie?.() ?? [];
            Object.assign(this.cookies, parseSetCookies(setCookie));

            const location = resp.headers.get('location') ?? undefined;
            const body = init.method === 'POST' && init.follow === false
                ? await resp.text().catch(() => '')
                : await resp.text();
            return { ok: resp.ok || resp.status === 302, status: resp.status, body, location };
        } catch {
            // Deliberately swallow the raw error (it can leak connection details).
            return { ok: false, status: 0, body: '' };
        }
    }

    private async getWithRetry(url: string, referer?: string, attempts = 3): Promise<FetchResult> {
        let last: FetchResult = { ok: false, status: 0, body: '' };
        for (let attempt = 1; attempt <= attempts; attempt += 1) {
            last = await this.rawFetch(url, { referer });
            if (last.ok) return last;
            if (last.status === 404) return last;
            if (attempt < attempts) await sleep(800 * attempt + Math.floor(Math.random() * 400));
        }
        return last;
    }

    /** Warm up: establish a session before collecting. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log('Establishing a fresh session…');
        const result = await this.getWithRetry(this.searchFormUrl(), BASE, 2);
        if (result.ok) {
            this.log('Session ready');
            this.warmedUp = true;
        } else {
            this.log('Session warm-up was inconclusive — proceeding anyway');
        }
    }

    /**
     * Run a keyword search: load the search form, submit it, and follow the
     * redirect to the first results page. Returns null when no session or
     * results page could be established.
     */
    async startSearch(params: SearchParams): Promise<StartedSearch | null> {
        const formUrl = this.searchFormUrl();
        const formRes = await this.getWithRetry(formUrl, BASE);
        if (!formRes.ok || !formRes.body) return null;

        const formAction = formRes.body.match(/<form[^>]*action="([^"]+)"/)?.[1];
        if (!formAction) return null;
        const postUrl = `${BASE}/${this.market}/${formAction.replace(/^\.\//, '').replace(/&amp;/g, '&')}`;

        const body = new URLSearchParams();
        body.set('__VIEWSTATE', hiddenValue(formRes.body, '__VIEWSTATE'));
        body.set('__VIEWSTATEGENERATOR', hiddenValue(formRes.body, '__VIEWSTATEGENERATOR'));
        body.set('__EVENTVALIDATION', hiddenValue(formRes.body, '__EVENTVALIDATION'));
        body.set('ctl00$main$shid', hiddenValue(formRes.body, 'ctl00$main$shid'));
        const country = hiddenValue(formRes.body, 'ctl00$main$chclCountry');
        if (country) body.set('ctl00$main$chclCountry', country);
        body.set('ctl00$txtKeyWords', params.keywords);
        body.set('ctl00$txtTitle', params.title ?? '');
        body.set('ctl00$txtLocations', params.location ?? '');
        body.set('selAge', params.daysBack ?? '7');
        body.set('selRad', snapRadius(params.radiusMiles ?? 50));
        body.set('selJType', JOB_TYPE_VALUES[params.jobType ?? 'any'] ?? '15');
        if (params.remoteOnly) {
            body.set('ctl00$RemoteWorking$chkRemoteWorking', 'on');
        }
        body.set('hdnAdv', 'PowerSearch');
        body.set('SearchType', '');

        const postRes = await this.rawFetch(postUrl, { method: 'POST', body: body.toString(), referer: formUrl, follow: false });
        const redirect = postRes.location;
        if (!redirect) return null;
        const resultsUrl = redirect.startsWith('http') ? redirect : `${BASE}${redirect}`;

        const resultsRes = await this.getWithRetry(resultsUrl, postUrl);
        if (!resultsRes.ok || !resultsRes.body) return null;

        const shid = resultsUrl.match(/shid=([A-F0-9]+)/i)?.[1]
            ?? resultsRes.body.match(/shid=([A-F0-9]+)/i)?.[1]
            ?? '';
        if (!shid) return null;

        const totalRaw = resultsRes.body.match(/name="ctl00\$main\$totalJobs"[^>]*value="([^"]*)"/)?.[1] ?? '0';
        return { shid, totalJobs: Number.parseInt(totalRaw, 10) || 0, html: resultsRes.body };
    }

    /** Fetch one results page for an established search session. */
    async fetchResultsPage(shid: string, page: number): Promise<string | null> {
        const url = `${BASE}/${this.market}/JobListing.aspx?shid=${encodeURIComponent(shid)}${page > 1 ? `&page=${page}` : ''}`;
        const res = await this.getWithRetry(url, this.searchFormUrl());
        if (!res.ok || !res.body) return null;
        return res.body;
    }

    /** Fetch a single job detail page from its canonical detail URL. */
    async fetchJobDetailPage(url: string): Promise<string | null> {
        const res = await this.getWithRetry(url, this.searchFormUrl());
        if (!res.ok || !res.body) return null;
        return res.body;
    }

    /**
     * Resolve a bare job ID to its detail page: look the ID up to find its
     * canonical detail link, then load that page.
     */
    async fetchJobDetailById(jobId: string): Promise<{ html: string; url: string } | null> {
        const lookupUrl = `${BASE}/${this.market}/JobSearch.aspx?jobid=${encodeURIComponent(jobId)}`;
        const lookup = await this.getWithRetry(lookupUrl, this.searchFormUrl());
        if (lookup.ok && lookup.body) {
            const { parseSearchCards } = await import('./mapping.js');
            const cards = parseSearchCards(lookup.body, this.market);
            const match = cards.find((c) => c.jobId === jobId.toUpperCase()) ?? cards[0];
            if (match?.jobUrl) {
                const detail = await this.getWithRetry(match.jobUrl, lookupUrl);
                if (detail.ok && detail.body) return { html: detail.body, url: match.jobUrl };
            }
        }
        return null;
    }

    /** Fetch any absolute JobServe URL (detail pages, shared search pages). */
    async fetchAbsoluteUrl(url: string): Promise<string | null> {
        const res = await this.getWithRetry(url, BASE);
        if (!res.ok || !res.body) return null;
        return res.body;
    }
}

/**
 * Collection client for Guardian Jobs listings.
 *
 * Sessions are warmed (homepage → search) on one sticky exit with cookies
 * kept between hops; collection then paginates search pages and job pages
 * with retries and polite jitter.
 *
 * All thrown errors are structured; user-facing text is produced exclusively
 * by utils/safeLog.ts so hosts and parameters never reach logs or output.
 */

import { ProxyAgent, request as undiciRequest } from 'undici';
import { buildProxyUrl, nextSessionId, type ProxyEnvConfig } from './proxy.js';

const SITE_BASE = 'https://jobs.theguardian.com';

const DEFAULT_RETRIES = 6;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRY_DELAY_MS = 1_200;

/**
 * Structured error for collection failures.
 * The message never contains a URL, host, or parameters.
 */
export class GuardianJobsClientError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'GuardianJobsClientError';
    }
}

export interface GuardianJobsClientOptions {
    /** Owner-configured proxy (local runs). */
    proxy?: ProxyEnvConfig;
    /** Externally supplied proxy URL supplier (Apify proxy on the platform). */
    getProxyUrl?: () => Promise<string | undefined>;
    /** Keep one sticky exit for the whole warm-up + collection chain. */
    stickySession?: boolean;
    timeout?: number;
    retries?: number;
    retryDelayMs?: number;
    log?: (message: string) => void;
}

const BROWSER_HEADERS: Record<string, string> = {
    'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    'accept-language': 'en-GB,en;q=0.9',
    'upgrade-insecure-requests': '1',
};

export class GuardianJobsClient {
    private readonly retries: number;
    private readonly retryDelayMs: number;
    private readonly timeout: number;
    private readonly proxy?: ProxyEnvConfig;
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly stickySession: boolean;
    private readonly log?: (message: string) => void;
    private sessionId: string;
    private cookies = new Map<string, string>();
    private readonly locationCache = new Map<string, number | null>();
    private readonly agents = new Map<string, ProxyAgent>();
    private requestCount = 0;
    private warmed = false;

    constructor(options: GuardianJobsClientOptions = {}) {
        this.retries = options.retries ?? DEFAULT_RETRIES;
        this.retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
        this.timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
        this.proxy = options.proxy;
        this.getProxyUrl = options.getProxyUrl;
        this.stickySession = options.stickySession ?? true;
        this.sessionId = nextSessionId();
        this.log = options.log;
    }

    private async resolveProxyUrl(): Promise<string | undefined> {
        if (this.getProxyUrl) {
            try {
                return (await this.getProxyUrl()) ?? undefined;
            } catch {
                return undefined;
            }
        }
        if (!this.proxy) return undefined;
        return buildProxyUrl(this.proxy, {
            country: this.proxy.country,
            session: this.stickySession ? this.sessionId : nextSessionId(),
        });
    }

    private async dispatcher(): Promise<ProxyAgent | undefined> {
        const proxyUrl = await this.resolveProxyUrl();
        if (!proxyUrl) return undefined;
        let agent = this.agents.get(proxyUrl);
        if (!agent) {
            agent = new ProxyAgent(proxyUrl);
            this.agents.set(proxyUrl, agent);
        }
        return agent;
    }

    private resetSession(): void {
        this.sessionId = nextSessionId();
        this.cookies = new Map();
        this.warmed = false;
    }

    private storeCookies(setCookie: string | string[] | undefined): void {
        if (!setCookie) return;
        const headers = Array.isArray(setCookie) ? setCookie : [setCookie];
        for (const header of headers) {
            const pair = header.split(';')[0];
            const eq = pair.indexOf('=');
            if (eq > 0) {
                this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
            }
        }
    }

    private cookieHeader(): string | undefined {
        if (!this.cookies.size) return undefined;
        return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    }

    private looksLikeBlock(status: number, body: string): boolean {
        if (status === 429 || status === 503 || status === 502) return true;
        if (!body) return true;
        if (body.length >= 8_000) return false;
        const low = body.toLowerCase();
        return (
            low.includes('just a moment') ||
            low.includes('challenge-platform') ||
            low.includes('captcha-delivery.com') ||
            low.includes('enable js and disable any ad blocker') ||
            low.includes('additional verification required')
        );
    }

    private async getText(url: string, referer?: string, timeoutMs?: number): Promise<{ status: number; body: string }> {
        const dispatcher = await this.dispatcher();
        const headers: Record<string, string> = { ...BROWSER_HEADERS };
        if (referer) headers.referer = referer;
        const cookie = this.cookieHeader();
        if (cookie) headers.cookie = cookie;

        const response = await undiciRequest(url, {
            method: 'GET',
            headers,
            dispatcher,
            headersTimeout: timeoutMs ?? this.timeout,
            bodyTimeout: (timeoutMs ?? this.timeout) + 10_000,
        });
        const body = await response.body.text();
        const setCookie = response.headers['set-cookie'];
        this.storeCookies(setCookie as string | string[] | undefined);
        return { status: response.statusCode, body };
    }

    /**
     * Warm-up chain: homepage → first search, same sticky exit + cookies.
     * Best-effort: failures just mean the next request starts cold.
     */
    async warmSession(): Promise<void> {
        if (this.warmed) return;
        const steps = [`${SITE_BASE}/`, `${SITE_BASE}/searchjobs/`];
        let prev: string | undefined;
        for (const url of steps) {
            try {
                const { status, body } = await this.getText(url, prev, 20_000);
                if (status >= 200 && status < 400 && !this.looksLikeBlock(status, body)) {
                    this.warmed = true;
                    this.log?.('Session ready');
                } else {
                    this.log?.('Warming connection…');
                }
            } catch {
                /* warm-up is best-effort */
            }
            prev = url;
        }
    }

    /** Fetch a page as HTML with retry + fresh session each attempt. */
    async fetchHtml(url: string, opts?: { warmup?: boolean }): Promise<string> {
        for (let attempt = 1; attempt <= this.retries; attempt += 1) {
            if ((opts?.warmup && attempt === 1) || !this.warmed) {
                await this.warmSession();
            }
            try {
                const { status, body } = await this.getText(url);

                if (status === 404) {
                    throw new GuardianJobsClientError('The item could not be found.', 404, false);
                }

                if (this.looksLikeBlock(status, body)) {
                    this.log?.(`Temporarily busy (status ${status}) — retrying (${attempt}/${this.retries})`);
                    this.resetSession();
                    await this.sleep(this.retryDelayMs * attempt + Math.floor(Math.random() * 800));
                    continue;
                }

                if (status >= 400) {
                    throw new GuardianJobsClientError('Collection failed.', status, status >= 500);
                }

                this.requestCount += 1;
                return body;
            } catch (error) {
                if (error instanceof GuardianJobsClientError && !error.retryable) throw error;
                if (attempt >= this.retries) {
                    throw new GuardianJobsClientError(`Collection failed after ${this.retries} attempts.`, undefined, false);
                }
                this.log?.(`Connection failed — retrying (${attempt}/${this.retries})`);
                this.resetSession();
                await this.sleep(this.retryDelayMs * attempt);
            }
        }

        throw new GuardianJobsClientError(`Collection failed after ${this.retries} attempts.`, undefined, false);
    }

    /**
     * Resolve a free-text place to the site's numeric location id.
     * Results are cached per run. Null when the text matches nothing —
     * callers then run the search unfiltered rather than empty.
     */
    async resolveLocationId(location: string): Promise<number | null> {
        const key = location.trim().toLowerCase();
        if (!key) return null;
        if (this.locationCache.has(key)) return this.locationCache.get(key) ?? null;
        try {
            const url = `${SITE_BASE}/location-lookup/?term=${encodeURIComponent(location.trim())}`;
            const body = await this.fetchHtml(url, { warmup: true });
            const start = body.indexOf('[');
            const end = body.lastIndexOf(']');
            if (start < 0 || end <= start) {
                this.locationCache.set(key, null);
                return null;
            }
            const suggestions = JSON.parse(body.slice(start, end + 1)) as Array<{
                label?: string;
                value?: number;
            }>;
            const exact = suggestions.find(
                (s) => typeof s.label === 'string' && s.label.trim().toLowerCase() === key,
            );
            const picked = exact ?? suggestions[0];
            const id = typeof picked?.value === 'number' ? picked.value : null;
            this.locationCache.set(key, id);
            return id;
        } catch {
            this.locationCache.set(key, null);
            return null;
        }
    }

    /** Search-results page for a keyword + location + 1-based page number. */
    async fetchSearchPage(keyword: string, location: string, page: number): Promise<string> {
        const params = new URLSearchParams();
        if (keyword.trim()) params.set('keywords', keyword.trim());
        const trimmedLocation = location.trim();
        if (trimmedLocation) {
            const locationId = await this.resolveLocationId(trimmedLocation);
            if (locationId === null) {
                this.log?.(`Location not recognized — searching across all locations.`);
            } else {
                // Same shape the site's own search form submits.
                params.set('LocationId', String(locationId));
                params.set('radialtown', trimmedLocation);
            }
        }
        params.set('countrycode', 'GB');
        if (page > 1) params.set('page', String(page));
        return this.fetchHtml(`${SITE_BASE}/searchjobs/?${params.toString()}`, { warmup: true });
    }

    /** Job page by numeric id or full URL. */
    async fetchJobPage(idOrUrl: string): Promise<string> {
        const trimmed = idOrUrl.trim();
        const url = /^https?:\/\//i.test(trimmed) ? trimmed : `${SITE_BASE}/job/${encodeURIComponent(trimmed)}/`;
        return this.fetchHtml(url, { warmup: true });
    }

    get totalRequests(): number {
        return this.requestCount;
    }

    async close(): Promise<void> {
        for (const agent of this.agents.values()) {
            try {
                await agent.close();
            } catch {
                /* ignore */
            }
        }
        this.agents.clear();
    }

    private sleep(ms: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }
}

/** Normalize a user-supplied job link to a canonical job URL + id. */
export function normalizeJobUrl(input: string): { jobId: string | null; jobUrl: string } {
    const trimmed = input.trim();
    const idMatch = trimmed.match(/\/job\/(\d{4,})\/?/i);
    if (idMatch) {
        const slugMatch = trimmed.match(/\/job\/\d{4,}\/([^/?#]*)/i);
        const slug = slugMatch?.[1]?.trim();
        return {
            jobId: idMatch[1],
            jobUrl: slug ? `${SITE_BASE}/job/${idMatch[1]}/${slug}/` : `${SITE_BASE}/job/${idMatch[1]}/`,
        };
    }
    if (/^\d{4,}$/.test(trimmed)) {
        return { jobId: trimmed, jobUrl: `${SITE_BASE}/job/${trimmed}/` };
    }
    return { jobId: null, jobUrl: trimmed };
}

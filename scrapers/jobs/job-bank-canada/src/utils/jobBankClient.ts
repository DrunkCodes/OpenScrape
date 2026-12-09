/**
 * Collection client for Job Bank Canada listings.
 *
 * Sessions are warmed (homepage → search) on one sticky exit with cookies
 * kept between hops; collection then paginates search pages and posting
 * pages with retries and polite jitter.
 *
 * All thrown errors are structured; user-facing text is produced exclusively
 * by utils/safeLog.ts so hosts and parameters never reach logs or output.
 */

import { ProxyAgent, request as undiciRequest } from 'undici';
import { buildProxyUrl, nextSessionId, type ProxyEnvConfig } from './proxy.js';

const SITE_BASE = 'https://www.jobbank.gc.ca';

const DEFAULT_RETRIES = 6;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRY_DELAY_MS = 1_200;

/**
 * Structured error for collection failures.
 * The message never contains a URL, host, or parameters.
 */
export class JobBankClientError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'JobBankClientError';
    }
}

export interface JobBankClientOptions {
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
    'accept-language': 'en-CA,en;q=0.9',
    'upgrade-insecure-requests': '1',
};

export class JobBankClient {
    private readonly retries: number;
    private readonly retryDelayMs: number;
    private readonly timeout: number;
    private readonly proxy?: ProxyEnvConfig;
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly stickySession: boolean;
    private readonly log?: (message: string) => void;
    private sessionId: string;
    private cookies = new Map<string, string>();
    private readonly agents = new Map<string, ProxyAgent>();
    private requestCount = 0;
    private warmed = false;

    constructor(options: JobBankClientOptions = {}) {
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
        const steps = [`${SITE_BASE}/`, `${SITE_BASE}/jobsearch/jobsearch?searchstring=cook`];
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
                    throw new JobBankClientError('The item could not be found.', 404, false);
                }

                if (this.looksLikeBlock(status, body)) {
                    this.log?.(`Temporarily busy (status ${status}) — retrying (${attempt}/${this.retries})`);
                    this.resetSession();
                    await this.sleep(this.retryDelayMs * attempt + Math.floor(Math.random() * 800));
                    continue;
                }

                if (status >= 400) {
                    throw new JobBankClientError('Collection failed.', status, status >= 500);
                }

                this.requestCount += 1;
                return body;
            } catch (error) {
                if (error instanceof JobBankClientError && !error.retryable) throw error;
                if (attempt >= this.retries) {
                    throw new JobBankClientError(`Collection failed after ${this.retries} attempts.`, undefined, false);
                }
                this.log?.(`Connection failed — retrying (${attempt}/${this.retries})`);
                this.resetSession();
                await this.sleep(this.retryDelayMs * attempt);
            }
        }

        throw new JobBankClientError(`Collection failed after ${this.retries} attempts.`, undefined, false);
    }

    /** Search-results page for a keyword + location + 1-based page number. */
    async fetchSearchPage(keyword: string, location: string, page: number): Promise<string> {
        const params = new URLSearchParams();
        if (keyword.trim()) params.set('searchstring', keyword.trim());
        if (location.trim()) params.set('locationstring', location.trim());
        params.set('sort', 'M');
        if (page > 1) params.set('page', String(page));
        return this.fetchHtml(`${SITE_BASE}/jobsearch/jobsearch?${params.toString()}`, { warmup: true });
    }

    /** Posting page by numeric id or full URL. */
    async fetchJobPage(idOrUrl: string): Promise<string> {
        const trimmed = idOrUrl.trim();
        const url = /^https?:\/\//i.test(trimmed)
            ? trimmed
            : `${SITE_BASE}/jobsearch/jobposting/${encodeURIComponent(trimmed)}`;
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

/** Normalize a user-supplied posting link to a canonical posting URL + id. */
export function normalizeJobUrl(input: string): { jobId: string | null; jobUrl: string } {
    const trimmed = input.trim();
    const idMatch = trimmed.match(/\/jobposting\/(\d{5,})/i);
    if (idMatch) {
        return { jobId: idMatch[1], jobUrl: `${SITE_BASE}/jobsearch/jobposting/${idMatch[1]}` };
    }
    if (/^\d{5,}$/.test(trimmed)) {
        return { jobId: trimmed, jobUrl: `${SITE_BASE}/jobsearch/jobposting/${trimmed}` };
    }
    return { jobId: null, jobUrl: trimmed };
}

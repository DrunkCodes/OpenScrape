/**
 * Collection client for Himalayas remote job listings.
 *
 * One shared connection pool with a sticky proxy session per run, polite
 * retries with backoff, and cursor/page pagination over the live feed.
 *
 * All thrown errors are structured; user-facing text is produced exclusively
 * by utils/safeLog.ts so hosts and parameters never reach logs or output.
 */

import { ProxyAgent, request as undiciRequest } from 'undici';
import { buildProxyUrl, nextSessionId, type ProxyEnvConfig } from './proxy.js';

const SITE_BASE = 'https://himalayas.app';
const PAGE_SIZE = 20;

const DEFAULT_RETRIES = 6;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRY_DELAY_MS = 1_200;

/**
 * Structured error for collection failures.
 * The message never contains a URL, host, or parameters.
 */
export class HimalayasClientError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'HimalayasClientError';
    }
}

export interface HimalayasClientOptions {
    /** Owner-configured proxy (local runs). */
    proxy?: ProxyEnvConfig;
    /** Externally supplied proxy URL supplier (Apify proxy on the platform). */
    getProxyUrl?: () => Promise<string | undefined>;
    /** Keep one sticky exit for the whole run. */
    stickySession?: boolean;
    timeout?: number;
    retries?: number;
    retryDelayMs?: number;
    log?: (message: string) => void;
}

export interface SearchJobsParams {
    q?: string;
    country?: string;
    worldwide?: boolean;
    excludeWorldwide?: boolean;
    seniority?: string;
    employmentType?: string;
    company?: string;
    timezone?: string;
    sort?: string;
    page?: number;
}

/** Raw job object as returned by the live feed. */
export interface HimalayasApiJob {
    title?: string;
    excerpt?: string;
    companyName?: string;
    companySlug?: string;
    companyLogo?: string;
    employmentType?: string;
    minSalary?: number | null;
    maxSalary?: number | null;
    salaryPeriod?: string;
    seniority?: string[];
    currency?: string;
    locationRestrictions?: string[];
    timezoneRestrictions?: Array<number | string>;
    categories?: string[];
    parentCategories?: string[];
    description?: string;
    pubDate?: string | number;
    expiryDate?: string | number;
    applicationLink?: string;
    guid?: string;
}

export interface HimalayasApiResponse {
    jobs?: HimalayasApiJob[];
    totalCount?: number;
    nextCursor?: string;
    limit?: number;
    offset?: number;
}

const JSON_HEADERS: Record<string, string> = {
    'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    accept: 'application/json, text/plain, */*',
    'accept-language': 'en-US,en;q=0.9',
};

export class HimalayasClient {
    private readonly retries: number;
    private readonly retryDelayMs: number;
    private readonly timeout: number;
    private readonly proxy?: ProxyEnvConfig;
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly stickySession: boolean;
    private readonly log?: (message: string) => void;
    private sessionId: string;
    private readonly agents = new Map<string, ProxyAgent>();
    private requestCount = 0;
    private warmed = false;

    constructor(options: HimalayasClientOptions = {}) {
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
        this.warmed = false;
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

    private async getJson(
        path: string,
        params: Record<string, string | number | boolean | undefined>,
    ): Promise<HimalayasApiResponse> {
        const query = new URLSearchParams();
        for (const [key, value] of Object.entries(params)) {
            if (value === undefined || value === '' || value === false) continue;
            query.set(key, String(value));
        }
        const url = `${SITE_BASE}${path}${query.size ? `?${query.toString()}` : ''}`;

        for (let attempt = 1; attempt <= this.retries; attempt += 1) {
            try {
                const dispatcher = await this.dispatcher();
                const response = await undiciRequest(url, {
                    method: 'GET',
                    headers: { ...JSON_HEADERS },
                    dispatcher,
                    headersTimeout: this.timeout,
                    bodyTimeout: this.timeout + 10_000,
                });
                const body = await response.body.text();

                if (response.statusCode === 404) {
                    throw new HimalayasClientError('The item could not be found.', 404, false);
                }

                if (this.looksLikeBlock(response.statusCode, body)) {
                    this.log?.(
                        `Temporarily busy (status ${response.statusCode}) — retrying (${attempt}/${this.retries})`,
                    );
                    this.resetSession();
                    await this.sleep(this.retryDelayMs * attempt + Math.floor(Math.random() * 800));
                    continue;
                }

                if (response.statusCode === 429) {
                    this.log?.(`Rate limited — retrying (${attempt}/${this.retries})`);
                    this.resetSession();
                    await this.sleep(this.retryDelayMs * attempt * 2 + Math.floor(Math.random() * 800));
                    continue;
                }

                if (response.statusCode >= 400) {
                    throw new HimalayasClientError(
                        'Collection failed.',
                        response.statusCode,
                        response.statusCode >= 500,
                    );
                }

                let parsed: HimalayasApiResponse;
                try {
                    parsed = JSON.parse(body) as HimalayasApiResponse;
                } catch {
                    throw new HimalayasClientError('Collection failed.', undefined, true);
                }

                this.requestCount += 1;
                this.warmed = true;
                return parsed;
            } catch (error) {
                if (error instanceof HimalayasClientError && !error.retryable) throw error;
                if (attempt >= this.retries) {
                    throw new HimalayasClientError(
                        `Collection failed after ${this.retries} attempts.`,
                        undefined,
                        false,
                    );
                }
                this.log?.(`Connection failed — retrying (${attempt}/${this.retries})`);
                this.resetSession();
                await this.sleep(this.retryDelayMs * attempt);
            }
        }

        throw new HimalayasClientError(`Collection failed after ${this.retries} attempts.`, undefined, false);
    }

    /**
     * Warm-up: one light feed request on the sticky session.
     * Best-effort: failures just mean the next request starts cold.
     */
    async warmSession(): Promise<void> {
        if (this.warmed) return;
        try {
            await this.getJson('/jobs/api', { limit: 1 });
            this.log?.('Session ready');
        } catch {
            /* warm-up is best-effort */
        }
    }

    /** Filtered job search (1-based pages, up to 20 jobs per page). */
    async searchJobs(params: SearchJobsParams): Promise<HimalayasApiResponse> {
        return this.getJson('/jobs/api/search', {
            q: params.q?.trim() || undefined,
            country: params.country?.trim() || undefined,
            worldwide: params.worldwide || undefined,
            exclude_worldwide: params.excludeWorldwide || undefined,
            seniority: params.seniority?.trim() || undefined,
            employment_type: params.employmentType?.trim() || undefined,
            company: params.company?.trim() || undefined,
            timezone: params.timezone?.trim() || undefined,
            sort: params.sort?.trim() || undefined,
            page: params.page && params.page > 1 ? params.page : undefined,
        });
    }

    /** Full unfiltered feed with cursor pagination (preferred) or offset. */
    async browseFeed(opts?: { limit?: number; cursor?: string }): Promise<HimalayasApiResponse> {
        const limit = Math.min(Math.max(opts?.limit ?? PAGE_SIZE, 1), PAGE_SIZE);
        return this.getJson('/jobs/api', {
            limit,
            cursor: opts?.cursor?.trim() || undefined,
        });
    }

    get totalRequests(): number {
        return this.requestCount;
    }

    /** Number of jobs returned per search page. */
    get pageSize(): number {
        return PAGE_SIZE;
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

/** Normalize a user-supplied job link to a canonical job URL + ids. */
export function normalizeJobUrl(input: string): {
    jobId: string | null;
    companySlug: string | null;
    jobUrl: string;
} {
    const trimmed = input.trim();
    const match = trimmed.match(/\/companies\/([^/?#]+)\/jobs\/([^/?#]+)/i);
    if (match) {
        const companySlug = match[1].toLowerCase();
        const jobSlug = match[2].toLowerCase();
        return {
            jobId: `${companySlug}/${jobSlug}`,
            companySlug,
            jobUrl: `https://himalayas.app/companies/${companySlug}/jobs/${jobSlug}`,
        };
    }
    return { jobId: null, companySlug: null, jobUrl: trimmed };
}

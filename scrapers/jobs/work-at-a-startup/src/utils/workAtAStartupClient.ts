/**
 * Collection client for Work at a Startup (Y Combinator).
 *
 * The jobs board and company pages are server-rendered documents that
 * already carry their data payload (listings, company profiles, job
 * details) inside the page, so collection reuses the same page loads a
 * visitor makes — one warmed session, polite retries, no browser.
 *
 * All thrown errors are structured; user-facing text is produced exclusively
 * by utils/safeLog.ts so hosts and parameters never reach logs or output.
 */

import { gotScraping, type OptionsInit, type Response } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { buildProxyUrl, nextSessionId, type ProxyEnvConfig } from './proxy.js';

export const SITE_BASE = 'https://www.workatastartup.com';

/** Role listing slugs accepted under /jobs/r/ (verified live paths). */
export const ROLE_SLUGS = [
    'all',
    'software-engineer',
    'designer',
    'product-manager',
    'data-scientist',
    'data-analyst',
    'devops-engineer',
    'marketing',
    'sales',
    'operations',
    'finance',
    'legal',
    'recruiting',
    'customer-support',
    'science',
] as const;

const DEFAULT_RETRIES = 8;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRY_DELAY_MS = 1_000;

/**
 * Structured error for collection failures.
 * The message never contains a URL, host, or parameters.
 */
export class WorkAtAStartupClientError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'WorkAtAStartupClientError';
    }
}

export interface WorkAtAStartupClientOptions {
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

const HEADERS: Record<string, string> = {
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'Upgrade-Insecure-Requests': '1',
};

/** Decode the HTML entities used inside the embedded page payload. */
export function decodeEntities(input: string): string {
    return input
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#(\d+);/g, (_, code: string) => {
            const n = Number.parseInt(code, 10);
            return Number.isFinite(n) ? String.fromCharCode(n) : _;
        });
}

/** Extract and parse the embedded page payload from a document. */
export function extractDataPage(html: string): { component: string; props: any } | null {
    const match = html.match(/<div[^>]+data-page="([\s\S]*?)"\s+id="/);
    if (!match) return null;
    try {
        const parsed = JSON.parse(decodeEntities(match[1])) as { component?: string; props?: any };
        if (!parsed || typeof parsed !== 'object' || !parsed.props) return null;
        return { component: String(parsed.component ?? ''), props: parsed.props };
    } catch {
        return null;
    }
}

/** Strip markup from a description payload into readable plain text. */
export function htmlToText(html: string | null | undefined): string | null {
    if (!html) return null;
    const text = decodeEntities(html)
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return text || null;
}

export interface ListingJob {
    id: number;
    title: string | null;
    jobType: string | null;
    location: string | null;
    roleType: string | null;
    salary: string | null;
    companyName: string | null;
    companySlug: string | null;
    companyBatch: string | null;
    companyOneLiner: string | null;
    companyLogoUrl: string | null;
    companyLastActiveAt: string | null;
    applyUrl: string | null;
}

export interface CompanyPayload {
    name: string | null;
    slug: string | null;
    batch: string | null;
    description: string | null;
    hiringDescriptionHtml: string | null;
    techDescriptionHtml: string | null;
    logoUrl: string | null;
    url: string | null;
    twitterUrl: string | null;
    facebookUrl: string | null;
    location: string | null;
    teamSize: number | null;
    industry: string | null;
    industries: string[];
    founders: Array<{
        name: string | null;
        avatarUrl: string | null;
        bio: string | null;
        linkedin: string | null;
    }>;
    jobs: Array<{
        id: number;
        title: string | null;
        location: string | null;
        jobType: string | null;
        salaryRange: string | null;
        equityRange: string | null;
        sponsorsVisa: string | null;
        minExperience: string | null;
    }>;
}

export interface JobDetailPayload {
    id: number;
    title: string | null;
    salaryRange: string | null;
    equityRange: string | null;
    location: string | null;
    jobType: string | null;
    sponsorsVisa: string | null;
    minExperience: string | null;
    skills: string[];
    descriptionHtml: string | null;
}

export class WorkAtAStartupClient {
    private readonly retries: number;
    private readonly retryDelayMs: number;
    private readonly timeout: number;
    private readonly proxy?: ProxyEnvConfig;
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly stickySession: boolean;
    private readonly log?: (message: string) => void;
    private cookieJar: CookieJar;
    private sessionId: string;
    private requestCount = 0;

    constructor(options: WorkAtAStartupClientOptions = {}) {
        this.retries = options.retries ?? DEFAULT_RETRIES;
        this.retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
        this.timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
        this.proxy = options.proxy;
        this.getProxyUrl = options.getProxyUrl;
        this.stickySession = options.stickySession ?? true;
        this.cookieJar = new CookieJar();
        this.sessionId = nextSessionId();
        this.log = options.log;
    }

    private async nextProxyUrl(): Promise<string | undefined> {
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

    private async baseOptions(extra?: OptionsInit): Promise<OptionsInit> {
        const proxyUrl = await this.nextProxyUrl();
        return {
            timeout: { request: this.timeout, connect: 10_000 },
            throwHttpErrors: false,
            responseType: 'text',
            headerGeneratorOptions: {
                browsers: [{ name: 'chrome', minVersion: 120, maxVersion: 129 }],
                devices: ['desktop'],
                operatingSystems: ['windows'],
            },
            http2: false,
            followRedirect: true,
            retry: { limit: 0 },
            ...(proxyUrl ? { proxyUrl } : {}),
            ...extra,
        };
    }

    private resetSession(): void {
        this.cookieJar = new CookieJar();
        this.sessionId = nextSessionId();
    }

    /**
     * Challenge pages are small (<5 KB). Real pages are 50 KB+ and carry the
     * same script tags, so block detection requires a small body — never
     * a bare keyword match.
     */
    private looksLikeBlock(body: string): boolean {
        if (!body) return true;
        if (body.length >= 5_000) return false;
        return (
            body.includes('captcha-delivery.com') ||
            body.includes('Please enable JS and disable any ad blocker') ||
            body.includes('Just a moment...') ||
            body.includes('challenge-platform') ||
            body.includes('challenges.cloudflare.com')
        );
    }

    private async raceRequest<T>(send: () => unknown): Promise<T> {
        return await Promise.race([
            send() as PromiseLike<T>,
            new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error('deadline exceeded')), this.timeout + 2_000),
            ),
        ]);
    }

    /**
     * Warm-up chain: homepage → jobs board, same sticky exit + cookie jar.
     * Establishes the session the listing pages expect. Best-effort.
     */
    async warmSession(): Promise<void> {
        const steps: { url: string; referer?: string; timeout: number }[] = [
            { url: `${SITE_BASE}/`, timeout: 20_000 },
            { url: `${SITE_BASE}/jobs/r/all`, referer: `${SITE_BASE}/`, timeout: 25_000 },
        ];
        for (const step of steps) {
            try {
                const response = await this.raceRequest<Response<string>>(
                    async () =>
                        gotScraping({
                            url: step.url,
                            ...(await this.baseOptions({
                                timeout: { request: step.timeout, connect: 10_000 },
                            })),
                            responseType: 'text' as const,
                            headers: { ...HEADERS, ...(step.referer ? { Referer: step.referer } : {}) },
                            cookieJar: this.cookieJar,
                        }),
                );
                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');
                if (status >= 200 && status < 400 && !this.looksLikeBlock(body)) {
                    this.log?.('Session ready');
                } else {
                    this.log?.('Warming connection…');
                }
            } catch {
                // Warm-up is best-effort.
            }
        }
    }

    /** Fetch a page as HTML with retry + fresh session each attempt. */
    async fetchHtml(url: string, opts?: { warmup?: boolean }): Promise<string> {
        for (let attempt = 1; attempt <= this.retries; attempt += 1) {
            if (opts?.warmup && attempt === 1) {
                await this.warmSession();
            }
            try {
                const response = await this.raceRequest<Response<string>>(
                    async () =>
                        gotScraping({
                            url,
                            ...(await this.baseOptions()),
                            responseType: 'text' as const,
                            headers: HEADERS,
                            cookieJar: this.cookieJar,
                        }),
                );

                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');

                if (status === 404) {
                    throw new WorkAtAStartupClientError('Item not found.', 404, false);
                }

                if (status === 429 || status === 503 || status === 502) {
                    this.log?.(`Temporarily busy (status ${status}) — retrying (${attempt}/${this.retries})`);
                    this.resetSession();
                    await this.sleep(this.retryDelayMs * attempt + Math.floor(Math.random() * 1_000));
                    continue;
                }

                if (status >= 400 || this.looksLikeBlock(body)) {
                    this.log?.(`Temporary issue (status ${status}) — retrying (${attempt}/${this.retries})`);
                    this.resetSession();
                    await this.sleep(this.retryDelayMs * attempt + Math.floor(Math.random() * 1_000));
                    continue;
                }

                this.requestCount += 1;
                return body;
            } catch (error) {
                if (error instanceof WorkAtAStartupClientError) throw error;
                this.log?.(`Connection failed — retrying (${attempt}/${this.retries})`);
                this.resetSession();
                await this.sleep(this.retryDelayMs * attempt);
            }
        }

        throw new WorkAtAStartupClientError(`Collection failed after ${this.retries} attempts.`, undefined, false);
    }

    /**
     * Jobs board listing for one role. Roles are the board's own server-side
     * filter; keyword matching happens against the returned cards.
     */
    async listJobs(
        role: string,
    ): Promise<{ jobs: ListingJob[]; totalJobsCount: number | null; currentRole: string | null }> {
        const safeRole = role.trim() || 'all';
        const html = await this.fetchHtml(`${SITE_BASE}/jobs/r/${encodeURIComponent(safeRole)}`);
        const page = extractDataPage(html);
        if (!page) {
            throw new WorkAtAStartupClientError('Listing payload missing.', undefined, true);
        }
        const jobs = Array.isArray(page.props?.jobs) ? (page.props.jobs as ListingJob[]) : [];
        const total = typeof page.props?.totalJobsCount === 'number' ? page.props.totalJobsCount : null;
        const currentRole = typeof page.props?.currentRole === 'string' ? page.props.currentRole : null;
        return { jobs, totalJobsCount: total, currentRole };
    }

    /** Full company profile payload for a company slug. */
    async getCompany(slug: string): Promise<{ company: CompanyPayload; otherCompanies: Array<Record<string, unknown>> }> {
        const html = await this.fetchHtml(`${SITE_BASE}/companies/${encodeURIComponent(slug)}`);
        const page = extractDataPage(html);
        const company = page?.props?.company as CompanyPayload | undefined;
        if (!company || !company.name) {
            throw new WorkAtAStartupClientError('Item not found.', 404, false);
        }
        const otherCompanies = Array.isArray(page?.props?.otherCompanies) ? page.props.otherCompanies : [];
        return { company, otherCompanies };
    }

    /** Full job detail payload for a numeric job id. */
    async getJobDetail(jobId: string): Promise<{ job: JobDetailPayload; company: Partial<CompanyPayload> | null }> {
        const html = await this.fetchHtml(`${SITE_BASE}/jobs/${encodeURIComponent(jobId)}`);
        const page = extractDataPage(html);
        const job = page?.props?.job as JobDetailPayload | undefined;
        if (!job || typeof job.id !== 'number') {
            throw new WorkAtAStartupClientError('Item not found.', 404, false);
        }
        const company = (page?.props?.company as Partial<CompanyPayload> | undefined) ?? null;
        return { job, company };
    }

    get totalRequests(): number {
        return this.requestCount;
    }

    private sleep(ms: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }
}

/** Build a canonical job URL from a numeric id. */
export function jobUrlForId(jobId: string | number): string {
    return `${SITE_BASE}/jobs/${jobId}`;
}

/** Build a canonical company URL from a slug. */
export function companyUrlForSlug(slug: string): string {
    return `${SITE_BASE}/companies/${slug}`;
}

/** Extract a numeric job id from a /jobs/{id} URL. */
export function parseJobIdFromUrl(url: string): string | null {
    const match = url.match(/workatastartup\.com\/jobs\/(\d+)/i);
    return match ? match[1] : null;
}

/** Extract a company slug from a /companies/{slug} URL. */
export function parseCompanySlugFromUrl(url: string): string | null {
    const match = url.match(/workatastartup\.com\/companies\/([A-Za-z0-9_-]+)/i);
    return match ? match[1].replace(/\/$/, '') : null;
}

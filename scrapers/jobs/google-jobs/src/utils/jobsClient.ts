import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { LogMessages } from './actorLog.js';
import { isBlockedResponse, parseSearchPage } from '../parsers/search.js';
import { enrichJobFromDetailHtml } from '../parsers/jobDetail.js';
import type { JobRecord, SearchPageResult } from '../types.js';
import { buildJobDetailUrl, buildSearchUrl, type SearchUrlOptions } from './url.js';

const HEADER_GENERATOR = {
    browsers: [{ name: 'chrome' as const, minVersion: 131 }],
    devices: ['desktop' as const],
    locales: ['en-US'],
    operatingSystems: ['windows' as const],
};

export class JobsApiError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'JobsApiError';
    }
}

export interface JobsClientOptions {
    getProxyUrl?: () => Promise<string | undefined>;
    maxRetries?: number;
    log?: (message: string) => void;
    domain?: string;
}

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

function browserHeaders(referer?: string): Record<string, string> {
    return {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'max-age=0',
        'Sec-Ch-Ua': '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
        'Sec-Ch-Ua-Mobile': '?0',
        'Sec-Ch-Ua-Platform': '"Windows"',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': referer ? 'same-origin' : 'none',
        'Sec-Fetch-User': '?1',
        'Upgrade-Insecure-Requests': '1',
        ...(referer ? { Referer: referer } : {}),
    };
}

export class JobsClient {
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly log?: (message: string) => void;
    private readonly domain: string;
    private sessionJar: CookieJar | null = null;
    private sessionProxy: string | undefined;
    private skipNextWarmup = false;

    constructor(options: JobsClientOptions) {
        this.getProxyUrl = options.getProxyUrl;
        this.maxRetries = options.maxRetries ?? 5;
        this.log = options.log;
        this.domain = options.domain ?? 'google.com';
    }

    async resolveProxyUrl(): Promise<string | undefined> {
        return this.getProxyUrl?.();
    }

    async seedSession(jar: CookieJar, proxyUrl?: string): Promise<void> {
        this.sessionJar = jar;
        this.sessionProxy = proxyUrl ?? await this.getProxyUrl?.();
        this.skipNextWarmup = true;
    }

    parseSearchHtml(
        html: string,
        options: {
            searchQuery: string | null;
            searchLocation: string | null;
            searchTaskIndex: number | null;
            searchTaskLabel: string | null;
            page: number;
            includeRaw?: boolean;
        },
    ): SearchPageResult {
        const parsed = parseSearchPage(html, {
            ...options,
            domain: this.domain,
        });
        return {
            jobs: parsed.jobs,
            nextPageToken: parsed.nextPageToken,
        };
    }

    private async resetSession(): Promise<void> {
        this.sessionJar = new CookieJar();
        this.sessionProxy = await this.getProxyUrl?.();
        this.skipNextWarmup = false;
    }

    private async ensureSession(forceNew = false): Promise<{ jar: CookieJar; proxyUrl?: string }> {
        if (forceNew || !this.sessionJar) {
            await this.resetSession();
        }
        return { jar: this.sessionJar!, proxyUrl: this.sessionProxy };
    }

    private async warmupSession(jar: CookieJar, proxyUrl?: string): Promise<void> {
        await sleep(1500 + Math.floor(Math.random() * 500));
        const homeUrl = `https://www.${this.domain}/?hl=en&gl=us`;
        await gotScraping({
            url: homeUrl,
            proxyUrl,
            cookieJar: jar,
            headerGeneratorOptions: HEADER_GENERATOR,
            headers: browserHeaders(),
            responseType: 'text',
            timeout: { request: 30_000 },
            throwHttpErrors: false,
            followRedirect: true,
            retry: { limit: 0 },
        });

        await jar.setCookie('CONSENT=YES+cb.20210328-17-p0.en+FX+667; Domain=.google.com; Path=/', `https://www.${this.domain}`);
        await jar.setCookie('SOCS=CAI; Domain=.google.com; Path=/', `https://www.${this.domain}`);
    }

    private async followEnableJsChallenge(
        html: string,
        referer: string,
        jar: CookieJar,
        proxyUrl?: string,
    ): Promise<boolean> {
        const sei = /enablejs\?sei=([A-Za-z0-9_-]+)/.exec(html)?.[1]
            ?? /sei=([A-Za-z0-9_-]+)/.exec(html)?.[1];
        if (!sei) return false;

        const enableUrl = `https://www.${this.domain}/httpservice/retry/enablejs?sei=${sei}`;
        const first = await gotScraping({
            url: enableUrl,
            proxyUrl,
            cookieJar: jar,
            headerGeneratorOptions: HEADER_GENERATOR,
            headers: browserHeaders(referer),
            responseType: 'text',
            timeout: { request: 30_000 },
            throwHttpErrors: false,
            followRedirect: false,
            retry: { limit: 0 },
        });

        const location = first.headers.location;
        if (location) {
            const nextUrl = location.startsWith('http')
                ? location
                : `https://www.${this.domain}${location.startsWith('/') ? '' : '/'}${location}`;
            await gotScraping({
                url: nextUrl,
                proxyUrl,
                cookieJar: jar,
                headerGeneratorOptions: HEADER_GENERATOR,
                headers: browserHeaders(referer),
                responseType: 'text',
                timeout: { request: 30_000 },
                throwHttpErrors: false,
                followRedirect: true,
                retry: { limit: 0 },
            });
        }

        return true;
    }

    private async requestSearchHtml(url: string, referer: string): Promise<{ body: string; statusCode: number }> {
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const forceNew = attempt > 1;
            const { jar, proxyUrl } = await this.ensureSession(forceNew);
            if (this.skipNextWarmup && attempt === 1) {
                this.skipNextWarmup = false;
            } else if (forceNew || attempt === 1) {
                await this.warmupSession(jar, proxyUrl);
            }

            try {
                const response = await gotScraping({
                    url,
                    proxyUrl,
                    cookieJar: jar,
                    headerGeneratorOptions: HEADER_GENERATOR,
                    headers: browserHeaders(referer),
                    responseType: 'text',
                    timeout: { request: 45_000 },
                    throwHttpErrors: false,
                    followRedirect: true,
                    retry: { limit: 0 },
                });

                const status = response.statusCode ?? 0;
                let body = response.body as string;
                let blocked = isBlockedResponse(body, status);

                if (blocked === 'searchguard') {
                    this.log?.(LogMessages.sessionRetry);
                    const resolved = await this.followEnableJsChallenge(body, referer, jar, proxyUrl);
                    if (resolved) {
                        await sleep(800 + Math.floor(Math.random() * 400));
                        const retry = await gotScraping({
                            url,
                            proxyUrl,
                            cookieJar: jar,
                            headerGeneratorOptions: HEADER_GENERATOR,
                            headers: browserHeaders(referer),
                            responseType: 'text',
                            timeout: { request: 45_000 },
                            throwHttpErrors: false,
                            followRedirect: true,
                            retry: { limit: 0 },
                        });
                        body = retry.body as string;
                        blocked = isBlockedResponse(body, retry.statusCode ?? 0);
                    }
                }

                if (blocked === 'rate_limit' || blocked === 'searchguard') {
                    this.log?.(blocked === 'rate_limit' ? LogMessages.requestRetry : LogMessages.sessionRetry);
                    await this.resetSession();
                    await sleep(1500 * attempt + Math.floor(Math.random() * 800));
                    continue;
                }

                if (status >= 400) {
                    throw new JobsApiError(`Search request failed (HTTP ${status})`, url, status, status >= 500);
                }

                return { body, statusCode: status };
            } catch (error) {
                if (error instanceof JobsApiError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) throw error;
                await this.resetSession();
                await sleep(1200 * attempt);
            }
        }

        throw new JobsApiError('Search request failed after retries', url, undefined, true);
    }

    async fetchSearchPage(
        options: SearchUrlOptions & {
            searchQuery: string | null;
            searchLocation: string | null;
            searchTaskIndex: number | null;
            searchTaskLabel: string | null;
            page: number;
            includeRaw?: boolean;
        },
    ): Promise<SearchPageResult> {
        const url = buildSearchUrl({ ...options, domain: this.domain });
        const referer = `https://www.${this.domain}/`;
        const { body } = await this.requestSearchHtml(url, referer);
        const parsed = parseSearchPage(body, {
            searchQuery: options.searchQuery,
            searchLocation: options.searchLocation,
            searchTaskIndex: options.searchTaskIndex,
            searchTaskLabel: options.searchTaskLabel,
            page: options.page,
            includeRaw: options.includeRaw,
            domain: this.domain,
        });

        return {
            jobs: parsed.jobs,
            nextPageToken: parsed.nextPageToken,
        };
    }

    async fetchJobDetail(base: JobRecord, query: string, language = 'en', includeRaw = false): Promise<JobRecord> {
        const detailUrl = buildJobDetailUrl(base.shareLink, query, base.htidocid, language, this.domain);
        if (!detailUrl) return base;

        const { body } = await this.requestSearchHtml(detailUrl, `https://www.${this.domain}/search?udm=8`);
        return enrichJobFromDetailHtml(base, body, includeRaw);
    }
}
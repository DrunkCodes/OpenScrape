import { gotScraping } from 'got-scraping';
import type { JobRemote, SearchRequest } from '../types.js';
import { LogMessages } from './actorLog.js';

const DEFAULT_API_TOKEN = '6bffb0f7832f00115da83e4c4043473e2a214f49758210234c6e88a899f9d119';

const DATE_MAP: Record<SearchRequest['datePosted'], string | undefined> = {
    any: undefined,
    day: '1',
    '3days': '3',
    week: '7',
    month: '14',
};

const JOB_TYPE_MAP: Record<string, string> = {
    fulltime: 'fulltime',
    parttime: 'parttime',
    contract: 'contract',
    temporary: 'temporary',
    internship: 'internship',
};

const EXPERIENCE_MAP: Record<string, string> = {
    entry_level: 'entry_level',
    mid_level: 'mid_level',
    senior_level: 'senior_level',
};

export class IndeedApiError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
        public readonly captcha = false,
    ) {
        super(message);
        this.name = 'IndeedApiError';
    }
}

export interface IndeedClientOptions {
    baseUrl?: string;
    getProxyUrl?: () => Promise<string | undefined>;
    maxRetries?: number;
    log?: (message: string) => void;
}

function applyRemoteFilter(params: Record<string, string | number>, remote: JobRemote[]): void {
    if (!remote.length) return;
    const wantsRemote = remote.includes('remote');
    const wantsOnsite = remote.includes('onsite');
    if (wantsRemote && !wantsOnsite) {
        params.remotejob = 1;
    }
}

function buildSearchParams(request: SearchRequest): Record<string, string | number> {
    const params: Record<string, string | number> = {
        q: request.query,
        l: request.location || '',
        start: request.start,
    };

    const fromage = DATE_MAP[request.datePosted];
    if (fromage) params.fromage = fromage;
    if (request.sort === 'date') params.sort = 'date';
    applyRemoteFilter(params, request.remoteFilter);
    if (request.radiusMiles > 0) params.radius = request.radiusMiles;

    if (request.company) {
        params.sc = `0kf:companyName(${request.company})`;
    }

    if (request.jobTypes.length === 1) {
        params.jt = JOB_TYPE_MAP[request.jobTypes[0]] ?? request.jobTypes[0];
    }

    if (request.experienceLevels.length === 1) {
        params.explvl = EXPERIENCE_MAP[request.experienceLevels[0]] ?? request.experienceLevels[0];
    }

    return params;
}

function isCaptchaHtml(body: string): boolean {
    return (
        body.includes('Security Check - Indeed.com')
        || body.includes('INDEED_CLOUDFLARE_STATIC_PAGE')
        || body.includes('Additional Verification Required')
    );
}

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

export class IndeedClient {
    private readonly baseUrl: string;
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly log?: (message: string) => void;

    constructor(options: IndeedClientOptions = {}) {
        this.baseUrl = (options.baseUrl ?? 'https://www.indeed.com').replace(/\/$/, '');
        this.getProxyUrl = options.getProxyUrl;
        this.maxRetries = options.maxRetries ?? 5;
        this.log = options.log;
    }

    private async requestText(
        url: string,
        options: {
            searchParams?: Record<string, string | number>;
        } = {},
    ): Promise<string> {
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const proxyUrl = await this.getProxyUrl?.();
            try {
                const response = await gotScraping({
                    url,
                    proxyUrl,
                    searchParams: options.searchParams,
                    useHeaderGenerator: true,
                    responseType: 'text',
                    timeout: { request: 45_000 },
                    throwHttpErrors: false,
                    followRedirect: true,
                    retry: { limit: 0 },
                });

                const status = response.statusCode ?? 0;
                const body = response.body as string;

                if (status === 429 || status === 503 || status === 403 || isCaptchaHtml(body)) {
                    this.log?.(isCaptchaHtml(body) || status === 403 ? LogMessages.captchaRetry : LogMessages.requestRetry);
                    await sleep(1200 * attempt + Math.floor(Math.random() * 800));
                    continue;
                }

                if (status >= 400) {
                    throw new IndeedApiError(`Request failed (HTTP ${status})`, url, status, status >= 500);
                }

                return body;
            } catch (error) {
                if (error instanceof IndeedApiError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) throw error;
                await sleep(1000 * attempt);
            }
        }

        throw new IndeedApiError('Request failed after retries', url, undefined, true);
    }

    async fetchSearchPage(request: SearchRequest): Promise<string> {
        return this.requestText(`${this.baseUrl}/jobs`, {
            searchParams: buildSearchParams(request),
        });
    }

    async fetchJobDetail(jobKey: string): Promise<string> {
        const url = `${this.baseUrl}/m/basecamp/viewjob`;
        const html = await this.requestText(url, {
            searchParams: { jk: jobKey, viewtype: 'embedded' },
        });

        if (!html.includes('_initialData') && !html.includes('jobDescriptionText')) {
            throw new IndeedApiError(
                'Job detail page missing data',
                `${url}?jk=${jobKey}`,
                200,
                true,
            );
        }

        return html;
    }

    async fetchCompanyJobsPage(companySlug: string, start = 0): Promise<string> {
        return this.requestText(`${this.baseUrl}/cmp/${companySlug}/jobs`, {
            searchParams: start > 0 ? { start } : undefined,
        });
    }

    async fetchMosaicPage(model: Record<string, unknown>, referer: string, csrfToken: string): Promise<string> {
        const proxyUrl = await this.getProxyUrl?.();

        const response = await gotScraping({
            url: `${this.baseUrl}/mosaic-provider-jobcards`,
            proxyUrl,
            searchParams: {
                indeedcsrftoken: csrfToken,
                'mosaic-provider-jobcards-model': JSON.stringify(model),
            },
            headers: {
                Accept: 'application/json',
                Referer: referer,
                'indeed-api-token': DEFAULT_API_TOKEN,
                'indeed-csrf-token': csrfToken,
            },
            responseType: 'text',
            timeout: { request: 45_000 },
            throwHttpErrors: false,
            retry: { limit: 0 },
        });

        const status = response.statusCode ?? 0;
        const body = response.body as string;
        if (status >= 400 || isCaptchaHtml(body)) {
            throw new IndeedApiError(`Mosaic request failed (HTTP ${status})`, `${this.baseUrl}/mosaic-provider-jobcards`, status, true, isCaptchaHtml(body));
        }
        return body;
    }
}
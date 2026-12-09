import { gotScraping } from 'got-scraping';
import { parseJobDetailPage } from '../parsers/detail.js';
import { parseSearchPage } from '../parsers/search.js';
import type { ReedJobDetails, SearchPageResult, SearchRequest } from '../types.js';
import { getBaseUrl, keywordPathSegment, normalizeCompanyPath, normalizeReedUrl } from './url.js';
import { LogMessages } from './actorLog.js';

const BASE_URL = getBaseUrl();

export class ReedApiError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'ReedApiError';
    }
}

export interface ReedClientOptions {
    getProxyUrl?: () => Promise<string | undefined>;
    maxRetries?: number;
    log?: (message: string) => void;
}

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

function appendBool(params: URLSearchParams, key: string, value: boolean | undefined): void {
    if (value) params.set(key, 'true');
}

function remoteParam(remote: SearchRequest['jobRemote']): string | undefined {
    if (remote.includes('remote') && !remote.includes('hybrid') && !remote.includes('onsite')) {
        return 'remote';
    }
    if (remote.length === 1 && remote[0] === 'hybrid') return 'hybrid';
    if (remote.length === 1 && remote[0] === 'onsite') return 'onSite';
    return undefined;
}

export function buildSearchUrl(request: SearchRequest): string {
    const path = keywordPathSegment(request.keywords);
    const params = new URLSearchParams();

    if (request.keywords.trim()) params.set('keywords', request.keywords.trim());
    if (request.location.trim()) params.set('location', request.location.trim());
    if (request.pageNo > 1) params.set('pageno', String(request.pageNo));

    if (request.jobEmploymentHours.includes('full_time')) params.set('fullTime', 'true');
    if (request.jobEmploymentHours.includes('part_time')) params.set('partTime', 'true');
    if (request.jobTypes.includes('permanent')) params.set('perm', 'true');
    if (request.jobTypes.includes('contract')) params.set('contract', 'true');
    if (request.jobTypes.includes('temporary')) params.set('temp', 'true');
    appendBool(params, 'graduate', request.graduateOnly);
    appendBool(params, 'direct', request.directEmployerOnly);
    appendBool(params, 'hideTrainingJobs', request.hideTrainingJobs);

    const remote = remoteParam(request.jobRemote);
    if (remote) params.set('remoteWorkingOption', remote);

    if (request.salaryFrom > 0) params.set('salaryFrom', String(request.salaryFrom));
    if (request.salaryTo > 0) params.set('salaryTo', String(request.salaryTo));
    if (request.proximityMiles > 0) params.set('proximity', String(request.proximityMiles));
    if (request.jobSort === 'date') params.set('sortBy', 'date');

    const query = params.toString();
    return query ? `${BASE_URL}/jobs/${path}?${query}` : `${BASE_URL}/jobs/${path}`;
}

export function buildCompanyJobsUrl(companyPath: string, pageNo = 1): string {
    const path = normalizeCompanyPath(companyPath);
    if (!path) throw new ReedApiError('Company profile path is empty', companyPath);
    if (pageNo > 1) return `${BASE_URL}${path}?pageno=${pageNo}`;
    return `${BASE_URL}${path}`;
}

export class ReedClient {
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly log?: (message: string) => void;

    constructor(options: ReedClientOptions = {}) {
        this.getProxyUrl = options.getProxyUrl;
        this.maxRetries = options.maxRetries ?? 4;
        this.log = options.log;
    }

    private async requestText(url: string): Promise<string> {
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const proxyUrl = await this.getProxyUrl?.();
            try {
                const response = await gotScraping({
                    url,
                    proxyUrl,
                    useHeaderGenerator: true,
                    responseType: 'text',
                    timeout: { request: 45_000 },
                    throwHttpErrors: false,
                    followRedirect: true,
                    retry: { limit: 0 },
                    headers: {
                        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                        'accept-language': 'en-GB,en;q=0.9',
                        referer: `${BASE_URL}/jobs`,
                    },
                });

                const status = response.statusCode ?? 0;
                const body = response.body as string;

                if (status === 429 || status === 503 || status === 403) {
                    this.log?.(LogMessages.requestRetry);
                    await sleep(1200 * attempt + Math.floor(Math.random() * 800));
                    continue;
                }

                if (status >= 400) {
                    throw new ReedApiError('Temporary service issue', url, status, status >= 500);
                }

                if (!body.includes('__NEXT_DATA__')) {
                    throw new ReedApiError('Listing data unavailable', url, status, true);
                }

                return body;
            } catch (error) {
                if (error instanceof ReedApiError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) throw error;
                await sleep(900 * attempt);
            }
        }

        throw new ReedApiError('Request failed after retries', url, undefined, true);
    }

    async fetchSearchPage(request: SearchRequest): Promise<SearchPageResult> {
        const url = buildSearchUrl(request);
        const html = await this.requestText(url);
        return parseSearchPage(html);
    }

    async fetchCompanyJobsPage(companyPath: string, pageNo = 1): Promise<SearchPageResult> {
        const url = buildCompanyJobsUrl(companyPath, pageNo);
        const html = await this.requestText(url);
        return parseSearchPage(html);
    }

    async fetchJobDetail(jobUrl: string): Promise<ReedJobDetails | null> {
        const url = normalizeReedUrl(jobUrl);
        const html = await this.requestText(url);
        return parseJobDetailPage(html);
    }
}
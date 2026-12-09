import { gotScraping } from 'got-scraping';
import type { JobDatePosted, JobRemote, JobType, SearchRequest, SeekJobDetailResult, SeekSearchResponse, SeekSiteConfig } from '../types.js';
import { LogMessages } from './actorLog.js';
import { buildSearchSourceUrl } from './url.js';

export const SEARCH_PAGE_SIZE = 20;

const DATE_MAP: Record<JobDatePosted, string | undefined> = {
    any: undefined,
    day: '1',
    '3days': '3',
    week: '7',
    month: '31',
};

const JOB_TYPE_MAP: Record<JobType, string> = {
    fulltime: '242',
    parttime: '243',
    contract: '244',
    casual: '245',
};

const REMOTE_MAP: Record<JobRemote, string> = {
    onsite: '1',
    hybrid: '2',
    remote: '3',
};

export class SeekApiError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'SeekApiError';
    }
}

export interface SeekClientOptions {
    site: SeekSiteConfig;
    getProxyUrl?: () => Promise<string | undefined>;
    maxRetries?: number;
    log?: (message: string) => void;
}

function applyJobType(params: Record<string, string>, jobTypes: JobType[]): void {
    if (jobTypes.length === 1) {
        params.worktype = JOB_TYPE_MAP[jobTypes[0]];
    }
}

function applyRemote(params: Record<string, string>, remote: JobRemote[]): void {
    if (remote.length === 1) {
        params.workarrangement = REMOTE_MAP[remote[0]];
    }
}

function buildSearchParams(request: SearchRequest): Record<string, string> {
    const params: Record<string, string> = {
        page: String(request.page),
    };

    if (request.keywords.trim()) params.keywords = request.keywords.trim();
    if (request.where.trim()) params.where = request.where.trim();
    if (request.companyName?.trim()) params.companyname = request.companyName.trim();
    if (request.advertiserId?.trim()) params.advertiserid = request.advertiserId.trim();

    const daterange = DATE_MAP[request.datePosted];
    if (daterange) params.daterange = daterange;
    if (request.sort === 'date') params.sortmode = 'ListedDate';

    applyJobType(params, request.jobTypes);
    applyRemote(params, request.jobRemote);

    return params;
}

function extractReduxData(html: string): Record<string, unknown> | null {
    const match = html.match(/window\.SEEK_REDUX_DATA\s*=\s*(\{[\s\S]*?\});/);
    if (!match) return null;
    try {
        return JSON.parse(match[1]) as Record<string, unknown>;
    } catch {
        return null;
    }
}

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

export class SeekClient {
    readonly site: SeekSiteConfig;
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly log?: (message: string) => void;

    constructor(options: SeekClientOptions) {
        this.site = options.site;
        this.getProxyUrl = options.getProxyUrl;
        this.maxRetries = options.maxRetries ?? 4;
        this.log = options.log;
    }

    private async request<T>(opts: {
        url: string;
        method?: string;
        searchParams?: Record<string, string>;
        responseType?: 'text' | 'json';
        referer?: string;
    }): Promise<T> {
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const proxyUrl = await this.getProxyUrl?.();
            try {
                const response = await gotScraping({
                    url: opts.url,
                    method: opts.method ?? 'GET',
                    proxyUrl,
                    searchParams: opts.searchParams,
                    responseType: opts.responseType ?? 'text',
                    timeout: { request: 45_000 },
                    throwHttpErrors: false,
                    retry: { limit: 0 },
                    headers: {
                        accept: opts.responseType === 'json' ? 'application/json' : 'text/html,application/json',
                        'accept-language': 'en-AU,en;q=0.9',
                        origin: this.site.baseUrl,
                        referer: opts.referer ?? `${this.site.baseUrl}/`,
                        'seek-site': this.site.seekSite,
                    },
                    headerGeneratorOptions: {
                        browsers: [{ name: 'chrome', minVersion: 120 }],
                        devices: ['desktop'],
                        locales: ['en-AU'],
                        operatingSystems: ['windows'],
                    },
                });

                const status = response.statusCode ?? 0;
                const body = response.body as T;

                if (status === 429 || status === 503 || status === 403) {
                    this.log?.(LogMessages.requestRetry);
                    await sleep(900 * attempt + Math.floor(Math.random() * 400));
                    continue;
                }

                if (status >= 400) {
                    throw new SeekApiError('Temporary service issue', opts.url, status, status >= 500);
                }

                return body;
            } catch (error) {
                if (error instanceof SeekApiError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) throw error;
                await sleep(800 * attempt);
            }
        }

        throw new SeekApiError('Connection unavailable — please try again', opts.url, undefined, true);
    }

    async fetchSearchPage(request: SearchRequest): Promise<SeekSearchResponse> {
        const searchParams = buildSearchParams(request);
        const referer = buildSearchSourceUrl(
            this.site.baseUrl,
            request.keywords,
            request.where,
            request.page,
        );

        const body = await this.request<string>({
            url: `${this.site.baseUrl}/api/jobsearch/v5/search`,
            searchParams,
            referer,
        });

        try {
            return JSON.parse(body) as SeekSearchResponse;
        } catch {
            throw new SeekApiError('Search results unavailable for this query', referer, 200, true);
        }
    }

    async fetchJobDetail(jobKey: string): Promise<SeekJobDetailResult | null> {
        const jobUrl = `${this.site.baseUrl}/job/${jobKey}`;
        const html = await this.request<string>({
            url: jobUrl,
            referer: `${this.site.baseUrl}/`,
        });

        const redux = extractReduxData(html);
        const jobdetails = redux?.jobdetails as Record<string, unknown> | undefined;
        const result = jobdetails?.result as SeekJobDetailResult | null | undefined;
        return result ?? null;
    }
}
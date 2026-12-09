import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { FALLBACK_CSRF_TOKEN, JOB_DETAIL_QUERY, JOB_SEARCH_QUERY } from '../graphql/queries.js';
import type { JobDetailPayload, JobSearchFilters, JobSearchPageResult, LocationType, ResolvedLocation } from '../types.js';
import { buildFilterParams, mapLocationType, parseJobDetailResponse, remoteLocation } from '../parsers/job.js';
import { LogMessages } from './actorLog.js';

const BASE_URL = 'https://www.glassdoor.com';
const PAGE_SIZE = 30;
const REMOTE_LOCATION_ID = 11047;

export class GlassdoorApiError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'GlassdoorApiError';
    }
}

export interface GlassdoorClientOptions {
    getProxyUrl?: () => Promise<string | undefined>;
    maxRetries?: number;
    countryId?: number;
    log?: (message: string) => void;
}

interface LocationAjaxItem {
    locationId: number;
    locationType: string;
    label?: string;
    longName?: string;
}

interface EmployerFindItem {
    id: number;
    label: string;
    logoURL?: string;
    website?: string;
}

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

export class GlassdoorClient {
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly countryId: number;
    private readonly log?: (message: string) => void;
    private readonly jar = new CookieJar();
    private csrfToken: string | null = null;
    private sessionReady = false;
    private sessionInit: Promise<void> | null = null;

    constructor(options: GlassdoorClientOptions = {}) {
        this.getProxyUrl = options.getProxyUrl;
        this.maxRetries = options.maxRetries ?? 3;
        this.countryId = options.countryId ?? 1;
        this.log = options.log;
    }

    private async ensureSession(): Promise<void> {
        if (this.sessionReady) return;
        if (!this.sessionInit) {
            this.sessionInit = this.initSession();
        }
        await this.sessionInit;
    }

    private async initSession(): Promise<void> {
        await this.jar.setCookie(`tldp=${this.countryId}; Domain=glassdoor.com; Path=/`, BASE_URL);
        await this.refreshCsrfTokenInternal();
        this.sessionReady = true;
    }

    private async request<T = string>(opts: {
        url: string;
        method?: string;
        headers?: Record<string, string>;
        json?: unknown;
        responseType?: 'text' | 'json';
        accept?: string;
    }): Promise<{ statusCode: number; body: T; headers: Record<string, string | string[] | undefined> }> {
        await this.ensureSession();

        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            try {
                const res = await this.rawRequest<T>(opts);
                return { ...res, headers: {} };
            } catch (error) {
                if (error instanceof GlassdoorApiError && error.statusCode === 403 && attempt < this.maxRetries) {
                    this.log?.(LogMessages.sessionRefresh);
                    this.sessionReady = false;
                    this.sessionInit = null;
                    await this.refreshCsrfTokenInternal();
                    this.sessionReady = true;
                    await sleep(700 * attempt);
                    continue;
                }
                if (error instanceof GlassdoorApiError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) throw error;
                await sleep(800 * attempt);
            }
        }

        throw new GlassdoorApiError('Connection unavailable — please try again', opts.url);
    }

    async refreshCsrfToken(): Promise<string> {
        await this.ensureSession();
        return this.csrfToken ?? FALLBACK_CSRF_TOKEN;
    }

    private async refreshCsrfTokenInternal(): Promise<string> {
        await this.jar.setCookie(`tldp=${this.countryId}; Domain=glassdoor.com; Path=/`, BASE_URL);

        const pages = [
            `${BASE_URL}/findPopularLocationAjax.htm?maxLocationsToReturn=1&term=New+York`,
            `${BASE_URL}/Job/computer-science-jobs.htm`,
        ];

        for (const pageUrl of pages) {
            try {
                const res = await this.rawRequest<string>({
                    url: pageUrl,
                    accept: pageUrl.includes('findPopular') ? 'application/json' : 'text/html',
                });
                const match = String(res.body).match(/"token":\s*"([^"]+)"/);
                if (match?.[1]) {
                    this.csrfToken = match[1];
                    return this.csrfToken;
                }
            } catch {
                // try next warmup page
            }
        }

        this.csrfToken = FALLBACK_CSRF_TOKEN;
        return this.csrfToken;
    }

    private async rawRequest<T = string>(opts: {
        url: string;
        method?: string;
        headers?: Record<string, string>;
        json?: unknown;
        responseType?: 'text' | 'json';
        accept?: string;
    }): Promise<{ statusCode: number; body: T }> {
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const proxyUrl = await this.getProxyUrl?.();
            try {
                const response = await gotScraping({
                    url: opts.url,
                    method: opts.method ?? 'GET',
                    proxyUrl,
                    cookieJar: this.jar,
                    headers: {
                        accept: opts.accept ?? '*/*',
                        'accept-language': 'en-US,en;q=0.9',
                        'apollographql-client-name': 'job-search-next',
                        'apollographql-client-version': '4.65.5',
                        origin: BASE_URL,
                        referer: `${BASE_URL}/`,
                        ...(opts.json ? { 'content-type': 'application/json' } : {}),
                        'gd-csrf-token': this.csrfToken ?? FALLBACK_CSRF_TOKEN,
                        ...opts.headers,
                    },
                    json: opts.json,
                    responseType: opts.responseType ?? 'text',
                    timeout: { request: 45_000 },
                    throwHttpErrors: false,
                    http2: false,
                    headerGeneratorOptions: {
                        browsers: [{ name: 'chrome', minVersion: 120 }],
                        devices: ['desktop'],
                        locales: ['en-US'],
                        operatingSystems: ['windows'],
                    },
                });

                const status = response.statusCode ?? 0;
                if (status === 429 || status === 503 || status === 999) {
                    this.log?.(LogMessages.requestRetry);
                    await sleep(900 * attempt + Math.floor(Math.random() * 400));
                    continue;
                }

                if (status >= 400) {
                    throw new GlassdoorApiError('Temporary service issue', opts.url, status, status >= 500);
                }

                return { statusCode: status, body: response.body as T };
            } catch (error) {
                if (error instanceof GlassdoorApiError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) throw error;
                await sleep(800 * attempt);
            }
        }

        throw new GlassdoorApiError('Connection unavailable — please try again', opts.url);
    }

    async resolveLocation(term: string, remoteOnly = false): Promise<ResolvedLocation | null> {
        if (remoteOnly || !term.trim()) {
            const remote = remoteLocation();
            return {
                locationId: remote.locationId,
                locationType: remote.locationType,
                label: 'Remote',
            };
        }

        const encoded = encodeURIComponent(term.trim());
        const res = await this.request<LocationAjaxItem[]>({
            url: `${BASE_URL}/findPopularLocationAjax.htm?maxLocationsToReturn=10&term=${encoded}`,
            responseType: 'json',
        });

        const items = Array.isArray(res.body) ? res.body : [];
        if (!items.length) return null;

        const first = items[0];
        return {
            locationId: first.locationId,
            locationType: mapLocationType(first.locationType),
            label: first.label || first.longName || term,
        };
    }

    async findEmployer(term: string): Promise<EmployerFindItem | null> {
        const encoded = encodeURIComponent(term.trim());
        const res = await this.request<string>({
            url: `${BASE_URL}/api-web/employer/find.htm?autocomplete=true&maxEmployersForAutocomplete=10&term=${encoded}`,
            accept: 'application/json',
        });

        try {
            const items = JSON.parse(res.body) as EmployerFindItem[];
            return items[0] ?? null;
        } catch {
            return null;
        }
    }

    private async graphRequest<T>(payload: unknown[]): Promise<T> {
        const res = await this.request<T>({
            url: `${BASE_URL}/graph`,
            method: 'POST',
            json: payload,
            responseType: 'json',
        });
        return res.body;
    }

    async searchJobsPage(options: {
        keyword: string;
        locationId: number;
        locationType: LocationType;
        pageNumber: number;
        pageCursor?: string | null;
        filters?: JobSearchFilters;
        sortBy?: 'relevant' | 'date';
        excludeJobIds?: string[];
        searchQuery?: string | null;
        searchLocation?: string | null;
        includeRaw?: boolean;
        sourceUrl?: string | null;
    }): Promise<JobSearchPageResult> {
        const filterParams = buildFilterParams(options.filters ?? {});
        const sort = options.sortBy === 'date' ? 'date' : 'relevant';
        const locationType = options.locationType;
        const locationId = options.locationId;

        const payload = [
            {
                operationName: 'JobSearchResultsQuery',
                variables: {
                    excludeJobListingIds: (options.excludeJobIds ?? []).map((id) => Number(id)).filter(Number.isFinite),
                    filterParams,
                    keyword: options.keyword || null,
                    numJobsToShow: PAGE_SIZE,
                    locationType,
                    locationId,
                    parameterUrlInput: `IL.0,12_I${locationType}${locationId}`,
                    pageNumber: options.pageNumber,
                    pageCursor: options.pageCursor ?? null,
                    fromage: options.filters?.daysOld ?? null,
                    sort,
                },
                query: JOB_SEARCH_QUERY,
            },
        ];

        const response = await this.graphRequest<Array<Record<string, unknown>>>(payload);
        const root = response?.[0] as Record<string, unknown> | undefined;
        if (!root || 'errors' in root) {
            throw new GlassdoorApiError('Job search unavailable for this query', `${BASE_URL}/graph`, 400, false);
        }

        const data = root.data as Record<string, unknown> | undefined;
        const jobListingsRoot = data?.jobListings as Record<string, unknown> | undefined;
        const listings = (jobListingsRoot?.jobListings as unknown[]) ?? [];
        const totalJobsCount = Number(jobListingsRoot?.totalJobsCount ?? 0) || null;
        const paginationCursors = (jobListingsRoot?.paginationCursors as Array<Record<string, unknown>>) ?? [];
        const nextCursor =
            paginationCursors.find((c) => Number(c.pageNumber) === options.pageNumber + 1)?.cursor as string | null ??
            null;

        const pageListings = listings.filter(
            (listing): listing is Record<string, unknown> =>
                typeof listing === 'object' && listing !== null,
        );

        return {
            listings: pageListings,
            totalJobsCount,
            pageNumber: options.pageNumber,
            nextCursor,
            hasMore:
                pageListings.length >= PAGE_SIZE &&
                (nextCursor != null || pageListings.length >= PAGE_SIZE),
        };
    }

    async fetchJobDetail(jobId: string): Promise<JobDetailPayload | null> {
        const payload = [
            {
                operationName: 'JobDetailQuery',
                variables: {
                    jl: Number(jobId),
                    queryString: 'q',
                    pageTypeEnum: 'SERP',
                },
                query: JOB_DETAIL_QUERY,
            },
        ];

        try {
            const response = await this.graphRequest<Array<Record<string, unknown>>>(payload);
            const root = response?.[0] as Record<string, unknown> | undefined;
            if (!root || 'errors' in root) return null;
            const data = root.data as Record<string, unknown> | undefined;
            if (!data) return null;
            return parseJobDetailResponse(data);
        } catch {
            return null;
        }
    }

    getRemoteLocation(): { locationId: number; locationType: LocationType } {
        return { locationId: REMOTE_LOCATION_ID, locationType: 'STATE' };
    }
}
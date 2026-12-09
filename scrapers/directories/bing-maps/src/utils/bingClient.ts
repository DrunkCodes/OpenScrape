import { gotScraping } from 'got-scraping';

import { describeSourceFailure } from './actorLog.js';

const MAPS_ORIGIN = 'https://www.bing.com';
const RESULTS_PER_PAGE = 20;

export interface MapCenter {
    latitude: number;
    longitude: number;
    zoom: number;
}

export interface BingClientOptions {
    /** May be async — the Apify Proxy SDK hands out a fresh session URL per call. */
    getProxyUrl: () => string | undefined | Promise<string | undefined>;
    language?: string;
    country?: string;
    timeoutMs?: number;
    requestDelayMs?: number;
    log?: (message: string) => void;
}

export interface SearchOverlayParams {
    query: string;
    first: number;
    center?: MapCenter | null;
}

export interface InfoboxParams {
    query: string;
    center?: MapCenter | null;
}

/**
 * Source client used by every collection feature. Handles locales, per-request
 * proxy sessions, pacing, timeouts and transient-failure retries so the features
 * above it stay focused on data.
 */
export class BingClient {
    private readonly getProxyUrl: () => string | undefined | Promise<string | undefined>;
    private readonly language: string;
    private readonly country: string;
    private readonly timeoutMs: number;
    private readonly requestDelayMs: number;
    private readonly log: (message: string) => void;

    constructor(options: BingClientOptions) {
        this.getProxyUrl = options.getProxyUrl;
        this.language = options.language ?? 'en';
        this.country = options.country ?? 'us';
        this.timeoutMs = options.timeoutMs ?? 45_000;
        this.requestDelayMs = Math.max(0, options.requestDelayMs ?? 150);
        this.log = options.log ?? (() => {});
    }

    static get resultsPerPage(): number {
        return RESULTS_PER_PAGE;
    }

    /** Locale tag derived from the run's language + country (e.g. en + us → en-US). */
    private get locale(): string {
        return this.country ? `${this.language}-${this.country.toUpperCase()}` : this.language;
    }

    private async request(url: string): Promise<string> {
        const proxyUrl = await this.getProxyUrl();
        await this.applyDelay();

        // Only transport failures are mapped to a safe sentence; non-2xx statuses
        // and empty bodies are reported below with their own specific wording.
        let statusCode = 0;
        let body: unknown;
        try {
            const response = await gotScraping({
                url,
                proxyUrl,
                responseType: 'text',
                timeout: { request: this.timeoutMs },
                retry: { limit: 2, methods: ['GET'] },
                headerGeneratorOptions: {
                    browsers: [{ name: 'chrome' }],
                    devices: ['desktop'],
                    locale: 'en-US',
                },
                headers: {
                    Referer: `${MAPS_ORIGIN}/maps`,
                    'Accept-Language': `${this.locale},${this.language};q=0.9`,
                },
            });
            statusCode = response.statusCode;
            body = response.body;
        } catch (error) {
            // Never let the raw error through: it can carry the request URL, its
            // query string, or the proxy endpoint, all of which are internal.
            const safeMessage = describeSourceFailure(error);
            this.log(`Could not read the data source — ${safeMessage}`);
            throw new Error(safeMessage);
        }

        if (statusCode !== 200) {
            throw new Error(`the data source declined the request (status ${statusCode})`);
        }
        if (typeof body !== 'string' || body.length === 0) {
            throw new Error('the data source returned no data');
        }
        return body;
    }

    private async applyDelay(): Promise<void> {
        if (!this.requestDelayMs) return;
        const jitter = this.requestDelayMs * 0.4;
        const delay = this.requestDelayMs + (Math.random() * 2 - 1) * jitter;
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, delay)));
    }

    /** Fetches one page of local search results. */
    async fetchSearchPage(params: SearchOverlayParams): Promise<string> {
        const search = new URLSearchParams();
        search.set('q', params.query);
        search.set('count', String(RESULTS_PER_PAGE));
        search.set('ecount', String(RESULTS_PER_PAGE));
        search.set('first', String(params.first));
        search.set('efirst', String(params.first + 1));
        if (params.center) {
            search.set('localCircularView', `${params.center.latitude}:${params.center.longitude}:${params.center.zoom}`);
        }
        return this.request(`${MAPS_ORIGIN}/maps/overlaybfpr?${search.toString()}`);
    }

    /** Fetches the detail card for a single business. */
    async fetchInfobox(params: InfoboxParams): Promise<string> {
        const search = new URLSearchParams();
        search.set('q', params.query);
        search.set('appid', 'DB7B1F68846405B47F5C72DFBB7B4B78C4B9EC1F');
        search.set('cardWidth', '424');
        if (params.center) {
            search.set('localObscuredView', `${params.center.latitude}:${params.center.longitude}:${params.center.zoom}`);
        }
        return this.request(`${MAPS_ORIGIN}/maps/infoboxoverlaybfpr?${search.toString()}`);
    }

    /** Fetches a business website for email/social discovery. */
    async fetchWebsiteHtml(url: string): Promise<string | null> {
        try {
            const response = await gotScraping({
                url,
                proxyUrl: await this.getProxyUrl(),
                responseType: 'text',
                timeout: { request: 15_000 },
                retry: { limit: 1 },
                headerGeneratorOptions: {
                    browsers: [{ name: 'chrome' }],
                    devices: ['desktop'],
                    locale: 'en-US',
                },
            });
            if (response.statusCode !== 200) return null;
            return response.body as string;
        } catch {
            return null;
        }
    }
}

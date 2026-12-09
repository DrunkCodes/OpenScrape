/**
 * Listing collection client: metro listing search, listing pages, and plain page
 * loads used by lead-detail enrichment.
 *
 * Ported from the proven production collector in the LeadzKit project. Routing
 * strategy (this is what keeps reads working):
 *  - Listing searches rotate across softer access countries and fresh sessions.
 *  - Listing pages use a dedicated sticky US session with its own cookie jar and
 *    a referral header; when a read is refused, the country falls back
 *    (us → a fresh us session → ca → fr) exactly as in production.
 * Every failure is reported as a fixed sentence — nothing from the network layer
 * is ever logged.
 */

import { gotScraping, type OptionsInit } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { windowFromBounds, type MarketDef } from '../config/markets.js';
import type { PropertyTypeFilter } from '../types.js';
import { buildProxyUrl, nextSessionId, type ProxyEnvConfig } from './proxy.js';
import { DataCollectionError } from './safeLog.js';
import { LogMessages } from './actorLog.js';
import { pacing } from './shared.js';

const DEFAULT_TIMEOUT_MS = 35_000;
const SEARCH_ATTEMPTS = 5;
/** Country fallback for listing pages, in order (mirrors the production collector). */
const LISTING_COUNTRIES = ['us', 'us', 'ca', 'fr'] as const;

/** Property types a user can narrow a search to. */
const PROPERTY_TYPE_IDS: Record<PropertyTypeFilter, number[]> = {
    house: [1],
    condo: [2],
    townhouse: [3],
    multi_family: [4],
    land: [5],
    other: [6, 7, 8],
};

const ALL_PROPERTY_TYPE_IDS = [1, 2, 3, 4, 5, 6, 7, 8];

/** One listing summary as the search returns it. */
export interface ListingSummary {
    propertyId?: number;
    listingId?: number;
    price?: { value?: number };
    beds?: number;
    baths?: number;
    sqFt?: { value?: number };
    lotSize?: { value?: number };
    yearBuilt?: { value?: number };
    streetLine?: { value?: string };
    city?: string;
    state?: string;
    zip?: string;
    postalCode?: { value?: string };
    latLong?: { value?: { latitude?: number; longitude?: number } };
    url?: string;
    mlsStatus?: string;
    dom?: { value?: number };
    hoa?: { value?: number };
    location?: { value?: string };
    propertyType?: number;
    uiPropertyType?: number;
    [key: string]: unknown;
}

export interface ListingClientOptions {
    proxyConfig?: ProxyEnvConfig | null;
    log?: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    };
}

export interface SearchOptions {
    /** Which batch of summaries to bring back (1 = the first batch). */
    batch: number;
    /** How many summaries to ask for in this batch. */
    batchSize: number;
    /** Narrow the search to these property types (empty = all). */
    propertyTypes: PropertyTypeFilter[];
}

function propertyTypeIds(types: PropertyTypeFilter[]): number[] {
    if (!types.length) return ALL_PROPERTY_TYPE_IDS;
    const ids = new Set<number>();
    for (const type of types) {
        for (const id of PROPERTY_TYPE_IDS[type]) ids.add(id);
    }
    return [...ids].sort((a, b) => a - b);
}

/** Client used for every read the Actor performs. */
export class ListingClient {
    private readonly proxyConfig: ProxyEnvConfig | null;
    private readonly log?: ListingClientOptions['log'];

    /** Rotating session for listing searches (country rotates per attempt). */
    private searchSessionId = nextSessionId();
    private searchJar = new CookieJar();
    private searchCountryIdx = 0;

    /**
     * Dedicated sticky session for listing pages — separate jar and session so a
     * search rotation never disturbs the cookies that keep page reads open.
     */
    private htmlSessionId = nextSessionId();
    private htmlJar = new CookieJar();

    private warmedUp = false;
    private requestCount = 0;
    private loadCount = 0;

    constructor(options: ListingClientOptions = {}) {
        this.proxyConfig = options.proxyConfig ?? null;
        this.log = options.log;
    }

    private connectionUrl(country: string, sessionId: string): string | undefined {
        if (!this.proxyConfig) return undefined;
        return buildProxyUrl(this.proxyConfig, country, sessionId);
    }

    /** Rotates the search session and steps to the next access country. */
    private rotateSearch(): void {
        this.searchCountryIdx = (this.searchCountryIdx + 1) % 6;
        this.searchSessionId = nextSessionId();
        this.searchJar = new CookieJar();
        this.log?.info(LogMessages.routeChange);
    }

    /** Fresh US session for listing pages (cookies that fail are never reused). */
    private rotateHtml(): void {
        this.htmlSessionId = nextSessionId();
        this.htmlJar = new CookieJar();
    }

    private async request(
        url: string,
        opts: {
            jar: CookieJar;
            country: string;
            sessionId: string;
            accept?: string;
            referer?: string;
            timeout?: number;
        },
    ): Promise<{ status: number; body: string }> {
        const options: OptionsInit = {
            url,
            proxyUrl: this.connectionUrl(opts.country, opts.sessionId),
            cookieJar: opts.jar,
            timeout: { request: opts.timeout ?? DEFAULT_TIMEOUT_MS },
            retry: { limit: 0 },
            throwHttpErrors: false,
            http2: false,
            useHeaderGenerator: true,
            headerGeneratorOptions: {
                browsers: [{ name: 'chrome', minVersion: 120 }],
                devices: ['desktop'],
                locales: ['en-US'],
                operatingSystems: ['windows'],
            },
            headers: {
                Accept: opts.accept ?? '*/*',
                Referer: opts.referer ?? 'https://www.redfin.com/',
                'Accept-Language': 'en-US,en;q=0.9',
            },
        };
        try {
            const response = await gotScraping(options);
            this.requestCount += 1;
            return { status: response.statusCode ?? 0, body: String(response.body ?? '') };
        } catch {
            // Never surface the underlying error — it can name the connection route.
            throw new DataCollectionError('network');
        }
    }

    /** A plain page load for enrichment (agent sites, candidate pages). */
    async fetchHtml(url: string, options: { accept?: string; timeout?: number } = {}): Promise<string | null> {
        try {
            const { status, body } = await this.request(url, {
                jar: this.searchJar,
                country: 'us',
                sessionId: this.searchSessionId,
                accept: options.accept ?? 'text/html,application/xhtml+xml',
                timeout: options.timeout ?? 20_000,
            });
            if (status < 200 || status >= 400) return null;
            return body.length ? body : null;
        } catch {
            return null;
        }
    }

    /** Number of listing pages read so far (used only for the run summary). */
    get totalPagesLoaded(): number {
        return this.loadCount;
    }

    /** Recognises a body that is not a real result set. */
    private looksBlocked(body: string): boolean {
        if (!body || body.length < 500) return true;
        return /Access Denied|captcha|are you a human|unusual traffic/i.test(body);
    }

    /** Reads the listing summaries out of a search payload. */
    private parseHomes(body: string): ListingSummary[] | null {
        try {
            let text = body.trim();
            if (text.startsWith('{}&&')) text = text.slice(4);
            const parsed = JSON.parse(text) as { payload?: { homes?: unknown } };
            const homes = parsed?.payload?.homes;
            if (!homes) return null;
            return Array.isArray(homes) ? (homes as ListingSummary[]) : null;
        } catch {
            return null;
        }
    }

    /** Softer access countries for searches, in rotation order. */
    private searchCountry(): string {
        return ['fr', 'de', 'gb', 'nl', 'ca', 'us'][this.searchCountryIdx] ?? 'us';
    }

    /**
     * Brings back one batch of listing summaries for a metro.
     * Retries across fresh sessions and access countries before giving up.
     */
    async searchListings(market: MarketDef, options: SearchOptions): Promise<ListingSummary[]> {
        const batchSize = Math.min(Math.max(options.batchSize, 1), 100);
        const uipt = propertyTypeIds(options.propertyTypes).join(',');
        const url =
            `https://www.redfin.com/stingray/api/gis` +
            `?al=1&market=${encodeURIComponent(market.market)}` +
            `&num_homes=${batchSize}&ord=redfin-recommended-asc` +
            `&page_number=${Math.max(options.batch, 1)}` +
            `&poly=${encodeURIComponent(windowFromBounds(market.bounds))}` +
            `&sf=1,2,3,5,6,7&status=9&uipt=${uipt}&v=8`;

        for (let attempt = 1; attempt <= SEARCH_ATTEMPTS; attempt += 1) {
            try {
                const { status, body } = await this.request(url, {
                    jar: this.searchJar,
                    country: this.searchCountry(),
                    sessionId: this.searchSessionId,
                });
                if (status === 403 || status === 429 || status === 503) {
                    this.log?.warning(LogMessages.busy);
                    this.rotateSearch();
                    await pacing(300 * attempt, 700 * attempt);
                    continue;
                }
                if (status !== 200 || this.looksBlocked(body)) {
                    this.rotateSearch();
                    await pacing(400 * attempt, 900 * attempt);
                    continue;
                }
                const homes = this.parseHomes(body);
                if (homes) {
                    this.loadCount += 1;
                    return homes;
                }
                this.rotateSearch();
                await pacing(400 * attempt, 900 * attempt);
            } catch {
                this.rotateSearch();
                await pacing(400 * attempt, 900 * attempt);
            }
        }

        throw new DataCollectionError('unavailable');
    }

    /**
     * Loads one listing page.
     *
     * Uses the dedicated sticky session with a referral header. On refusal the
     * country falls back in order (us → fresh us session → ca → fr) — the same
     * sequence the production collector uses to keep page reads working.
     */
    async fetchListingPage(pathOrUrl: string): Promise<string> {
        const url = pathOrUrl.startsWith('http')
            ? pathOrUrl
            : `https://www.redfin.com${pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`}`;

        for (const country of LISTING_COUNTRIES) {
            try {
                // One warm-up read before the very first page request.
                if (!this.warmedUp) {
                    const warm = await this.request('https://www.redfin.com/', {
                        jar: this.htmlJar,
                        country: 'us',
                        sessionId: this.htmlSessionId,
                        accept: 'text/html,application/xhtml+xml',
                    });
                    this.warmedUp = true;
                    if (process.env.ACTOR_DEBUG_FETCH === '1') {
                        this.log?.warning(`debug warm-up: status=${warm.status} len=${warm.body.length}`);
                    }
                }

                const { status, body } = await this.request(url, {
                    jar: this.htmlJar,
                    country,
                    sessionId: this.htmlSessionId,
                    accept: 'text/html,application/xhtml+xml',
                    referer: 'https://www.redfin.com/',
                });

                if (status === 200 && body.length > 50_000 && body.includes('listingAgents')) {
                    this.loadCount += 1;
                    return body;
                }
                if (status === 200 && body.length > 100_000) {
                    this.loadCount += 1;
                    return body;
                }
                if (process.env.ACTOR_DEBUG_FETCH === '1') {
                    this.log?.warning(`debug page: country=${country} status=${status} len=${body.length} marker=${body.includes('listingAgents')}`);
                }

                // A refused US read burns that session — start a fresh one and
                // continue down the fallback list.
                if (country === 'us') this.rotateHtml();
                await pacing(250, 500);
            } catch {
                if (country === 'us') this.rotateHtml();
                await pacing(300, 600);
            }
        }

        return '';
    }

    /** Releases per-run resources. Kept for entry-point symmetry — nothing to do. */
    async close(): Promise<void> {
        /* stateless HTTP client — no persistent handles to release */
    }
}

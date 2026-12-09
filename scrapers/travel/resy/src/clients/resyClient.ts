/**
 * Collection client.
 *
 * Session handling is deliberately self-contained: one sticky session per
 * attempt (stable exit + consistent cookie context), automatic rotation and a
 * short backoff when the source is busy. Every failure is normalised into a
 * `CollectionError` that carries a fixed, user-safe kind — raw errors (which
 * can embed a host, URL or query string) are never re-thrown or logged.
 */

import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import {
    MAX_FETCH_ATTEMPTS,
    REQUEST_TIMEOUT_MS,
    USER_AGENT,
} from '../config/constants.js';
import type { ProxyEnvConfig } from '../utils/proxy.js';
import { buildProxyUrl, nextSessionId, sanitizeSessionId } from '../utils/proxy.js';
import { sleep } from '../utils/concurrency.js';

/** Builds a proxy URL for a sticky session id. Supplied by the Actor on the platform. */
export type ProxyUrlFactory = (sessionId: string) => Promise<string | undefined>;

export type CollectionErrorKind = 'busy' | 'unavailable' | 'network' | 'timeout' | 'unexpected';

/** Normalised, user-safe failure. Carries no host, URL or parameter data. */
export class CollectionError extends Error {
    readonly kind: CollectionErrorKind;

    constructor(kind: CollectionErrorKind) {
        super(kind);
        this.name = 'CollectionError';
        this.kind = kind;
    }
}

export interface ResyClientOptions {
    /** Platform path: managed proxy, one country-targeted session per id. */
    proxyUrlFactory?: ProxyUrlFactory;
    /** Local path: proxy read from environment variables. */
    localProxyConfig?: ProxyEnvConfig | null;
    /** Fixed country for local sessions. */
    proxyCountry?: string;
}

export interface MarketListingOptions {
    marketCode: string;
    collection: string;
    day: string;
    partySize: number;
    limit: number;
    offset: number;
}

export interface CatalogOptions {
    day: string;
    partySize: number;
    limit: number;
    offset: number;
}

export interface NearbyOptions {
    lat: number;
    lng: number;
    day: string;
    partySize: number;
    limit: number;
    bookmark?: number | null;
}

export interface NearbyResult {
    venues: unknown[];
    bookmark: number | null;
}

/** Public site origin — used only to establish a consistent cookie context. */
const WEB_ORIGIN = 'https://resy.com';
/** Data origin for the collection calls. */
const API_ORIGIN = 'https://api.resy.com';

/** Fallback key used only when no override is supplied. Never surfaced to users. */
const FALLBACK_KEY = 'VbWk7s3L4KiK5fzlO7JD3Q5EYolJI7n5';

function classify(raw: string): CollectionErrorKind {
    const text = raw.toLowerCase();
    if (/timeout|timed out|etimedout|deadline|aborted/.test(text)) return 'timeout';
    if (/enotfound|eai_again|econnrefused|econnreset|socket|network|tls|dns|proxy|tunnel/.test(text)) {
        return 'network';
    }
    return 'unexpected';
}

interface Session {
    jar: CookieJar;
    client: ReturnType<typeof gotScraping.extend>;
    id: string;
    warmed: boolean;
}

export class ResyClient {
    /** Count of collection requests issued — surfaced as a run statistic. */
    upstreamRequestCount = 0;

    private readonly options: ResyClientOptions;
    private session: Session | null = null;
    private sessionCounter = 0;
    private apiKey = process.env.RESY_API_KEY?.trim() || FALLBACK_KEY;
    private rotateOnNextRequest = false;

    constructor(options: ResyClientOptions = {}) {
        this.options = options;
    }

    private async resolveProxyUrl(sessionId: string): Promise<string | null> {
        if (this.options.proxyUrlFactory) {
            try {
                const url = await this.options.proxyUrlFactory(sessionId);
                if (url) return url;
            } catch {
                /* fall back to the local configuration when the platform proxy is unavailable */
            }
        }
        const local = this.options.localProxyConfig;
        if (local?.host && local.port) {
            return buildProxyUrl(local, this.options.proxyCountry ?? local.country ?? 'us', sessionId);
        }
        return null;
    }

    private async createSession(forceNew: boolean): Promise<Session> {
        if (this.session && !forceNew) return this.session;

        this.sessionCounter += 1;
        const id = sanitizeSessionId(`${nextSessionId()}_${this.sessionCounter}`);
        const proxyUrl = await this.resolveProxyUrl(id);
        const jar = new CookieJar();

        const client = gotScraping.extend({
            cookieJar: jar,
            // got-scraping handles the tunnel itself; a fresh client per session
            // keeps the exit stable for the life of the session.
            ...(proxyUrl ? { proxyUrl } : {}),
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'application/json, text/plain, */*',
                'X-Origin': WEB_ORIGIN,
                Authorization: `ResyAPI api_key="${this.apiKey}"`,
                'Cache-Control': 'no-cache',
            },
            retry: { limit: 0 },
            timeout: { request: REQUEST_TIMEOUT_MS },
            throwHttpErrors: false,
            responseType: 'text',
        }) as Session['client'];

        const session: Session = { jar, client, id, warmed: false };
        this.session = session;
        return session;
    }

    /** Establish cookies once per session so later requests look consistent. */
    private async warm(session: Session): Promise<void> {
        if (session.warmed) return;
        try {
            await session.client.get(WEB_ORIGIN, {
                headers: { Accept: 'text/html,application/xhtml+xml' },
            });
        } catch {
            /* warming is best-effort — collection still attempts to proceed */
        }
        session.warmed = true;
    }

    private async rotate(reason: CollectionErrorKind): Promise<void> {
        this.rotateOnNextRequest = false;
        this.session = null;
        if (reason === 'busy') await sleep(1500 + Math.random() * 1500);
        else await sleep(400 + Math.random() * 600);
    }

    /**
     * Issue one collection request with automatic session rotation, a bounded
     * retry budget and normalised failures.
     */
    private async withRetry<T>(run: (session: Session) => Promise<T>): Promise<T> {
        let lastKind: CollectionErrorKind = 'unexpected';

        for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt += 1) {
            const session = await this.createSession(this.rotateOnNextRequest || attempt > 1);
            this.rotateOnNextRequest = false;

            try {
                await this.warm(session);
                this.upstreamRequestCount += 1;
                return await run(session);
            } catch (error) {
                if (error instanceof CollectionError) throw error;
                lastKind = classify(error instanceof Error ? error.message : String(error));
                if (attempt >= MAX_FETCH_ATTEMPTS) break;
                await this.rotate(lastKind);
            }
        }

        throw new CollectionError(lastKind);
    }

    /** The source signalled a hard block — rotate before the next request. */
    private markBlocked(): void {
        this.rotateOnNextRequest = true;
    }

    private static async parseJson(session: Session, url: string, init?: Record<string, unknown>): Promise<unknown> {
        let response: { statusCode: number; body: string };
        try {
            response = (await session.client(url, init as never)) as { statusCode: number; body: string };
        } catch (error) {
            throw new CollectionError(classify(error instanceof Error ? error.message : String(error)));
        }

        const { statusCode, body } = response;
        if (statusCode === 401 || statusCode === 403) throw new CollectionError('unavailable');
        if (statusCode === 429 || statusCode === 503) throw new CollectionError('busy');
        if (statusCode >= 500) throw new CollectionError('unavailable');
        // Nothing exists for this reference — an empty page, not a failure.
        if (statusCode === 400 || statusCode === 404) return [];
        if (statusCode !== 200) throw new CollectionError('unexpected');

        try {
            return JSON.parse(body);
        } catch {
            // A 200 that is not the expected payload means the request did not
            // reach the data — surface it as a normal, retryable failure.
            throw new CollectionError('unexpected');
        }
    }

    /** Curated market collection, offset paginated. */
    async listMarket(options: MarketListingOptions): Promise<unknown[] | null> {
        return this.withRetry(async (session) => {
            const url = new URL(
                `${API_ORIGIN}/3/cities/${encodeURIComponent(options.marketCode)}/list/${options.collection}`,
            );
            url.searchParams.set('day', options.day);
            url.searchParams.set('party_size', String(options.partySize));
            url.searchParams.set('limit', String(options.limit));
            url.searchParams.set('offset', String(options.offset));

            const json = await ResyClient.parseJson(session, url.toString());
            if (json === null) return null;
            const venues = (json as { results?: { venues?: unknown[] } })?.results?.venues;
            return Array.isArray(venues) ? venues : [];
        });
    }

    /** Full venue catalog page, offset paginated. */
    async listCatalog(options: CatalogOptions): Promise<unknown[] | null> {
        return this.withRetry(async (session) => {
            const url = new URL(`${API_ORIGIN}/3/venues`);
            url.searchParams.set('day', options.day);
            url.searchParams.set('party_size', String(options.partySize));
            url.searchParams.set('limit', String(options.limit));
            url.searchParams.set('offset', String(options.offset));

            const json = await ResyClient.parseJson(session, url.toString());
            if (json === null) return null;
            const venues = (json as { results?: { venues?: unknown[] } })?.results?.venues;
            return Array.isArray(venues) ? venues : [];
        });
    }

    /** Geo-radius discovery around a point, cursor paginated. */
    async findNearby(options: NearbyOptions): Promise<NearbyResult> {
        const result = await this.withRetry(async (session) => {
            const body: Record<string, unknown> = {
                lat: options.lat,
                long: options.lng,
                day: options.day,
                party_size: options.partySize,
                limit: options.limit,
            };
            if (options.bookmark != null) body.bookmark = options.bookmark;

            const json = await ResyClient.parseJson(session, `${API_ORIGIN}/4/find`, {
                method: 'POST',
                json: body,
            });
            if (json === null) return { venues: [], bookmark: null } as NearbyResult;

            const payload = json as {
                bookmark?: unknown;
                results?: { venues?: unknown[] };
            };
            const venues = Array.isArray(payload?.results?.venues) ? payload.results!.venues! : [];
            const bookmark = typeof payload?.bookmark === 'number' ? payload.bookmark : null;
            return { venues, bookmark } as NearbyResult;
        });

        if (!result.venues.length) this.markBlocked();
        return result;
    }

    /** Refresh the request key when the source rejects the current one. */
    async refreshKey(): Promise<boolean> {
        try {
            const session = await this.createSession(false);
            const home = (await session.client.get(WEB_ORIGIN, {
                headers: { Accept: 'text/html' },
            })) as { statusCode?: number; body?: string };
            const bundleName = home.body?.match(/app\.([0-9a-f]+)\.js/);
            if (!bundleName) return false;
            const bundle = (await session.client.get(`${WEB_ORIGIN}/modules/app.${bundleName[1]}.js`)) as {
                body?: string;
            };
            const key = bundle.body?.match(/apiKey:"([^"]+)"/);
            if (!key) return false;
            this.apiKey = key[1];
            this.markBlocked();
            return true;
        } catch {
            this.markBlocked();
            return false;
        }
    }
}

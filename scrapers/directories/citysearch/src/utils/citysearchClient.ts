/**
 * Citysearch collection core — session reuse, layered identity rotation,
 * and clean failure semantics.
 *
 * Never logs raw errors: callers present sanitized, user-facing messages only.
 */

import { Session } from 'impers';
import { fetch as undiciFetch, ProxyAgent } from 'undici';
import {
    parseDetailJson,
    parseReviewsJson,
    parseSearchItems,
    type ParsedBusiness,
    type ParsedReview,
    type ParsedSearchResult,
} from './mapping.js';

const GRAPHQL_URL = 'https://apis.elocal.com/citygrid/graphql';
const DETAIL_URL = 'https://apis.elocal.com/citygrid/profile/places/v2/detail';
const REVIEWS_URL = 'https://apis.elocal.com/citygrid/imported-listing/reviews';
const PUBLISHER = 'cgm_ez';
const AFFILIATE = 'citysearch';
const REFERER = 'https://www.citysearch.com/';
const IMPERSONATE_TARGET = 'chrome';

export interface CitysearchClientOptions {
    /** Stable identity for the run (sticky session). */
    getProxyUrl: () => string | undefined;
    /** Brand-new identity — used after a block so a flagged identity is never reused. */
    freshProxyUrl: () => string | undefined;
    /** Session-less identity — used for third-party business sites. */
    rotatingProxyUrl?: () => string | undefined;
    /** Third-party websites keep their bytes off the premium pool by default. */
    siteProxyUrl?: () => string | undefined;
    delayBetweenRequestsMs?: number;
    log?: (message: string) => void;
}

export interface SearchOutcome extends ParsedSearchResult {
    blocked: boolean;
    /** True when the page could not be retrieved at all (network/identity). */
    failed: boolean;
}

export interface BusinessOutcome {
    business: ParsedBusiness | null;
    blocked: boolean;
    failed: boolean;
}

export interface ReviewsOutcome {
    reviews: ParsedReview[];
    businessName: string | null;
    businessId: string | null;
    blocked: boolean;
    failed: boolean;
}

function escapeGraphql(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');
}

function locationClause(location: string): string {
    const zip = location.trim().match(/^(\d{5})(?:-\d{4})?$/);
    if (zip) return `postalCode: "${zip[1]}"`;
    const comma = location.split(',');
    if (comma.length >= 2) {
        const state = comma[comma.length - 1].trim();
        const city = comma.slice(0, -1).join(',').trim();
        return `city: "${escapeGraphql(city)}", state: "${escapeGraphql(state)}"`;
    }
    const parts = location.trim().split(/\s+/);
    if (parts.length >= 2) {
        const state = parts[parts.length - 1];
        const city = parts.slice(0, -1).join(' ');
        return `city: "${escapeGraphql(city)}", state: "${escapeGraphql(state)}"`;
    }
    return `city: "${escapeGraphql(location.trim())}"`;
}

function searchQuery(term: string, location: string): string {
    return `{ distributionSearch( request: { searchTerm: "${escapeGraphql(term)}", ${locationClause(location)}, affiliateIntegrationCode: "${AFFILIATE}" } ) { importedListing { importedListing { importedListingId listingId listingName listingType street1 street2 city stateOrProvince postalCode organicPhone services { id name } } images { imageId primary originalUrl } } } }`;
}

const RETRYABLE_STATUS = new Set([403, 408, 425, 429, 500, 502, 503, 504]);

export class CitysearchClient {
    private readonly getProxyUrl: () => string | undefined;
    private readonly freshProxyUrl: () => string | undefined;
    private readonly rotatingProxyUrl?: () => string | undefined;
    private readonly siteProxyUrl?: () => string | undefined;
    private readonly delayMs: number;
    private readonly log?: (message: string) => void;

    /** The run's sticky identity. */
    private session: Session | null = null;
    private sessionClosing = false;
    private warmedUp = false;
    private readonly siteAgents = new Map<string, ProxyAgent>();

    constructor(opts: CitysearchClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.freshProxyUrl = opts.freshProxyUrl;
        this.rotatingProxyUrl = opts.rotatingProxyUrl;
        this.siteProxyUrl = opts.siteProxyUrl;
        this.delayMs = Math.max(0, opts.delayBetweenRequestsMs ?? 400);
        this.log = opts.log;
    }

    private async openSession(proxyUrl: string | undefined): Promise<Session> {
        const previous = this.session;
        if (previous) {
            this.session = null;
            void previous.close().catch(() => undefined);
        }
        this.session = new Session({
            impersonate: IMPERSONATE_TARGET,
            proxy: proxyUrl,
            timeout: 30,
        });
        return this.session;
    }

    private async currentSession(): Promise<Session> {
        if (!this.session) await this.openSession(this.getProxyUrl());
        return this.session!;
    }

    private async sleep(): Promise<void> {
        const jitter = this.delayMs + Math.floor(Math.random() * 250);
        if (jitter > 0) await new Promise((resolve) => setTimeout(resolve, jitter));
    }

    private async postJson(url: string, body: unknown, freshIdentity: boolean): Promise<{ ok: boolean; status: number; json: unknown; blocked: boolean }> {
        try {
            const session = freshIdentity
                ? await this.openSession(this.freshProxyUrl())
                : await this.currentSession();
            const response = await session.post(url, {
                headers: {
                    Accept: 'application/json',
                    Origin: 'https://www.citysearch.com',
                    Referer: REFERER,
                },
                json: body,
                allowRedirects: true,
                maxRedirects: 5,
                timeout: 30,
            });
            const status = (response as { status?: number }).status ?? 0;
            const text = (response as { text?: string }).text ?? '';
            const blocked = status === 403 || status === 429 || status === 503;
            if (status < 200 || status >= 300 || !text) return { ok: false, status, json: null, blocked };
            try {
                return { ok: true, status, json: JSON.parse(text), blocked: false };
            } catch {
                return { ok: false, status, json: null, blocked: false };
            }
        } catch {
            return { ok: false, status: 0, json: null, blocked: false };
        }
    }

    private async getJson(url: string, freshIdentity: boolean): Promise<{ ok: boolean; status: number; json: unknown; blocked: boolean }> {
        try {
            const session = freshIdentity
                ? await this.openSession(this.freshProxyUrl())
                : await this.currentSession();
            const response = await session.get(url, {
                headers: {
                    Accept: 'application/json',
                    Origin: 'https://www.citysearch.com',
                    Referer: REFERER,
                },
                allowRedirects: true,
                maxRedirects: 5,
                timeout: 30,
            });
            const status = response.status ?? 0;
            const text = response.text ?? '';
            const blocked = status === 403 || status === 429 || status === 503;
            if (status < 200 || status >= 300 || !text) return { ok: false, status, json: null, blocked };
            try {
                return { ok: true, status, json: JSON.parse(text), blocked: false };
            } catch {
                return { ok: false, status, json: null, blocked: false };
            }
        } catch {
            return { ok: false, status: 0, json: null, blocked: false };
        }
    }

    /** Warm up: establish a session before collecting. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log?.('Establishing a fresh session…');
        const result = await this.getJson(`${DETAIL_URL}?id=18581644&publisher=${PUBLISHER}&format=json`, false);
        if (result.ok) {
            this.log?.('Session ready');
            this.warmedUp = true;
        } else {
            this.log?.('Session warm-up was inconclusive — proceeding anyway');
        }
    }

    /** Search businesses by term + location (single page of catalog results). */
    async searchBusinesses(term: string, location: string): Promise<SearchOutcome> {
        const query = searchQuery(term, location);
        for (let attempt = 0; attempt <= 3; attempt += 1) {
            if (attempt > 0) await this.sleep();
            const result = await this.postJson(GRAPHQL_URL, { query }, attempt > 0);
            if (!result.ok) {
                if (result.blocked || result.status === 0 || RETRYABLE_STATUS.has(result.status)) continue;
                return { businesses: [], totalCount: null, hasMore: false, blocked: result.blocked, failed: true };
            }
            const data = result.json as { data?: { distributionSearch?: Array<{ importedListing?: unknown }> }; errors?: unknown };
            if (data?.errors || !Array.isArray(data?.data?.distributionSearch)) {
                return { businesses: [], totalCount: null, hasMore: false, blocked: false, failed: false };
            }
            const parsed = parseSearchItems(data.data.distributionSearch as Parameters<typeof parseSearchItems>[0]);
            return { ...parsed, blocked: false, failed: false };
        }
        return { businesses: [], totalCount: null, hasMore: false, blocked: false, failed: true };
    }

    /** Full business record by imported listing id or profile URL. */
    async getBusinessDetail(urlOrId: string): Promise<BusinessOutcome> {
        const id = /^\d+$/.test(urlOrId.trim()) ? urlOrId.trim() : (urlOrId.match(/\/profile\/(?:video\/)?(\d+)/i)?.[1] ?? null);
        if (!id) return { business: null, blocked: false, failed: false };
        const target = `${DETAIL_URL}?id=${encodeURIComponent(id)}&publisher=${PUBLISHER}&format=json`;
        for (let attempt = 0; attempt <= 3; attempt += 1) {
            if (attempt > 0) await this.sleep();
            const result = await this.getJson(target, attempt > 0);
            if (!result.ok) {
                if (result.blocked || result.status === 0 || RETRYABLE_STATUS.has(result.status)) continue;
                return { business: null, blocked: result.blocked, failed: true };
            }
            const payload = result.json as { locations?: Array<Record<string, unknown>>; errors?: unknown };
            if (payload?.errors || !Array.isArray(payload?.locations) || !payload.locations.length) {
                return { business: null, blocked: false, failed: false };
            }
            const business = parseDetailJson(payload.locations[0], `https://www.citysearch.com/profile/${id}`);
            if (!business.businessName) return { business: null, blocked: false, failed: false };
            return { business, blocked: false, failed: false };
        }
        return { business: null, blocked: false, failed: true };
    }

    /** Public reviews for a business id or profile URL. */
    async getReviews(urlOrId: string): Promise<ReviewsOutcome> {
        const id = /^\d+$/.test(urlOrId.trim()) ? urlOrId.trim() : (urlOrId.match(/\/profile\/(?:video\/)?(\d+)/i)?.[1] ?? null);
        if (!id) return { reviews: [], businessName: null, businessId: null, blocked: false, failed: false };
        for (let attempt = 0; attempt <= 3; attempt += 1) {
            if (attempt > 0) await this.sleep();
            const result = await this.postJson(REVIEWS_URL, [Number(id)], attempt > 0);
            if (!result.ok) {
                if (result.blocked || result.status === 0 || RETRYABLE_STATUS.has(result.status)) continue;
                return { reviews: [], businessName: null, businessId: id, blocked: result.blocked, failed: true };
            }
            const parsed = parseReviewsJson(result.json, id);
            return { ...parsed, businessName: null, businessId: id, blocked: false, failed: false };
        }
        return { reviews: [], businessName: null, businessId: id, blocked: false, failed: true };
    }

    /**
     * Fetch a public business website (homepage or contact page) for lead
     * details. Never throws; returns null when the site cannot be reached.
     */
    async fetchThirdParty(url: string): Promise<string | null> {
        const cheap = this.siteProxyUrl?.();
        const result = await this.fetchThirdPartyAttempt(url, cheap);
        if (result) return result;
        const rescue = this.rotatingProxyUrl?.();
        if (rescue) {
            return this.fetchThirdPartyAttempt(url, rescue);
        }
        return null;
    }

    private async fetchThirdPartyAttempt(url: string, proxyUrl: string | undefined): Promise<string | null> {
        let agent = proxyUrl ? this.siteAgents.get(proxyUrl) : undefined;
        if (proxyUrl && !agent) {
            agent = new ProxyAgent(proxyUrl);
            this.siteAgents.set(proxyUrl, agent);
            if (this.siteAgents.size > 16) {
                const oldest = this.siteAgents.keys().next().value;
                if (oldest) this.siteAgents.delete(oldest);
            }
        }
        try {
            const response = await undiciFetch(url, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'en-US,en;q=0.9',
                },
                dispatcher: agent,
                redirect: 'follow',
                signal: AbortSignal.timeout(15_000),
            } as Parameters<typeof undiciFetch>[1]);
            if (!response.ok) return null;
            return await response.text();
        } catch {
            return null;
        }
    }

    /** Close the run's session (called by entry points before exit). */
    async close(): Promise<void> {
        if (this.sessionClosing) return;
        this.sessionClosing = true;
        try {
            await this.session?.close();
        } catch {
            /* closing is best-effort */
        }
        this.session = null;
    }
}

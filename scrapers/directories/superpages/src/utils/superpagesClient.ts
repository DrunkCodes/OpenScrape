/**
 * Superpages collection core — fast catalog extraction with session reuse,
 * layered identity rotation, and clean failure semantics. No rendering, no
 * browser: the transport presents a browser-equivalent client signature while
 * still collecting with plain, fast requests (the same approach the sibling
 * directory actors use).
 *
 * Never logs raw errors: callers present sanitized, user-facing messages only.
 */

import { Session } from 'impers';
import { fetch as undiciFetch, ProxyAgent } from 'undici';
import {
    parseBusinessDetail,
    parseReviewPage,
    parseSearchResults,
    type ParsedBusiness,
    type ParsedReview,
    type ParsedSearchResult,
} from './mapping.js';

const BASE = 'https://www.superpages.com';
const IMPERSONATE_TARGET = 'chrome';

export interface SuperpagesClientOptions {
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

export interface FetchOutcome {
    ok: boolean;
    status: number;
    body: string;
    /** True when the response was a page the run should treat as unavailable. */
    blocked: boolean;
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

function browserHeaders(referer?: string): Record<string, string> {
    const headers: Record<string, string> = {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'max-age=0',
    };
    if (referer) headers.Referer = referer;
    return headers;
}

const RETRYABLE_STATUS = new Set([403, 408, 425, 429, 500, 502, 503, 504]);

export class SuperpagesClient {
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

    constructor(opts: SuperpagesClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.freshProxyUrl = opts.freshProxyUrl;
        this.rotatingProxyUrl = opts.rotatingProxyUrl;
        this.siteProxyUrl = opts.siteProxyUrl;
        this.delayMs = Math.max(0, opts.delayBetweenRequestsMs ?? 500);
        this.log = opts.log;
    }

    private async openSession(proxyUrl: string | undefined): Promise<Session> {
        const previous = this.session;
        if (previous) {
            this.session = null;
            // Close outside the request path; a broken handle must not fail the run.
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

    /**
     * One request attempt on one identity. Never throws.
     * A blocked attempt is followed by a brand-new identity so a flagged
     * visitor is never reused.
     */
    private async attempt(
        url: string,
        referer: string | undefined,
        options: { freshIdentity?: boolean } = {},
    ): Promise<FetchOutcome> {
        try {
            const session = options.freshIdentity
                ? await this.openSession(this.freshProxyUrl())
                : await this.currentSession();

            const response = await session.get(url, {
                headers: browserHeaders(referer),
                allowRedirects: true,
                maxRedirects: 10,
                timeout: 30,
            });

            const status = response.status ?? 0;
            const body = response.text ?? '';
            const blocked = status === 403 || status === 429 || status === 503;
            return { ok: status >= 200 && status < 300, status, body, blocked };
        } catch {
            // Deliberately swallow the raw error (it can leak connection details).
            return { ok: false, status: 0, body: '', blocked: false };
        }
    }

    /**
     * Fetch a page with automatic identity replacement and bounded retries.
     * The first attempt uses the run's sticky identity; blocked attempts get a
     * fresh one.
     */
    async fetchPage(url: string, opts: { referer?: string; retries?: number } = {}): Promise<FetchOutcome> {
        const retries = Math.max(0, Math.min(opts.retries ?? 3, 6));
        let last: FetchOutcome = { ok: false, status: 0, body: '', blocked: false };

        for (let attemptIndex = 0; attemptIndex <= retries; attemptIndex += 1) {
            if (attemptIndex > 0) await this.sleep();
            last = await this.attempt(url, opts.referer, { freshIdentity: attemptIndex > 0 });
            if (last.ok && last.body) return last;
            if (!RETRYABLE_STATUS.has(last.status) && last.status !== 0) return last;
        }
        return last;
    }

    /** Warm up: establish a session before collecting. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log?.('Establishing a fresh session…');
        const result = await this.fetchPage(`${BASE}/`, { retries: 3 });
        if (result.ok) {
            this.log?.('Session ready');
            this.warmedUp = true;
        } else {
            this.log?.('Session warm-up was inconclusive — proceeding anyway');
        }
    }

    /** Search businesses by term + location. Page numbers start at 1. */
    async searchBusinesses(
        term: string,
        location: string,
        page: number,
        options: { includeSponsored?: boolean } = {},
    ): Promise<SearchOutcome> {
        const params = new URLSearchParams({ search_terms: term, geo_location_terms: location });
        if (page > 1) params.set('page', String(page));
        const url = `${BASE}/search?${params.toString()}`;

        const result = await this.fetchPage(url, { referer: `${BASE}/` });
        if (!result.ok || !result.body) {
            return { businesses: [], totalCount: null, hasMore: false, blocked: result.blocked, failed: true };
        }

        const parsed = parseSearchResults(result.body, { includeSponsored: options.includeSponsored });
        return { ...parsed, blocked: false, failed: false };
    }

    /** Full business record by directory URL. */
    async getBusinessDetail(url: string): Promise<BusinessOutcome> {
        const result = await this.fetchPage(url, { referer: `${BASE}/` });
        if (!result.ok || !result.body) return { business: null, blocked: result.blocked, failed: true };

        const business = parseBusinessDetail(result.body, url);
        if (!business.businessName) return { business: null, blocked: false, failed: false };
        return { business, blocked: false, failed: false };
    }

    /**
     * Public reviews + ratings for a business page. Profiles carry their
     * public reviews with them, so the first call collects the full set and
     * later pages report no further rows.
     */
    async getReviews(url: string, page: number): Promise<ReviewsOutcome> {
        if (page > 1) {
            return { reviews: [], businessName: null, businessId: null, blocked: false, failed: false };
        }
        const result = await this.fetchPage(url, { referer: `${BASE}/` });
        if (!result.ok || !result.body) {
            return { reviews: [], businessName: null, businessId: null, blocked: result.blocked, failed: true };
        }
        const parsed = parseReviewPage(result.body);
        return { ...parsed, blocked: false, failed: false };
    }

    /**
     * Fetch a public business website (homepage or contact page) for lead
     * details. Never throws; returns null when the site cannot be reached.
     * Uses the cheapest available route — these are ordinary small-business
     * sites, not the protected directory.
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

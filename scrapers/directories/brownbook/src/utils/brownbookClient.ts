/**
 * Fast per-item client for the Brownbook directory.
 *
 * Collection stays lightweight: directory listings, company profiles and
 * public reviews travel as small structured payloads, and one warmed
 * connection pool serves the whole run. A single secrecy-safe error type sits
 * at the boundary: callers never see a URL, host, parameter, or identity.
 */

import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { LogMessages } from './actorLog.js';

function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}

/** Jittered backoff so a busy source gets breathing room. */
function backoffMs(attempt: number): number {
    return Math.min(12_000, 800 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 400);
}

/**
 * Size ceilings so a pathological response can never dominate a run.
 * Real payloads sit far below these (measured: ~100 KB for a 30-row
 * listings page, ~30 KB for a company profile).
 */
const MAX_DIRECTORY_RESPONSE_BYTES = 5_000_000;
/**
 * Business sites are scanned for contacts only, so anything past this is not
 * worth holding. Oversized pages keep their head AND tail — contact details
 * live in the navigation and the footer, never in the middle.
 */
const MAX_SITE_RESPONSE_BYTES = 2_000_000;
const SITE_HEAD_BYTES = 1_000_000;
const SITE_TAIL_BYTES = 500_000;

/** Attempts per directory request (fresh identity per attempt). */
const MAX_REQUEST_ATTEMPTS = 5;
/** Consecutive dead requests (nothing served at all) before the run is blocked. */
const MAX_BLOCK_STORMS = 6;

const APP_BASE = 'https://api.brownbook.net/app';

const JSON_HEADERS = {
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Sec-Fetch-Dest': 'empty',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Site': 'same-origin',
};

/** Per-lane traffic accounting — owner diagnostic, never names a host or URL. */
export interface TrafficPhase {
    requests: number;
    failed: number;
    wireBytes: number;
    decodedBytes: number;
}

export interface TrafficReport {
    phases: Record<string, TrafficPhase>;
    totalRequests: number;
    totalWireBytes: number;
    totalDecodedBytes: number;
}

/** Raw directory row (all fields optional — the mapper decides). */
export type DirectoryRow = Record<string, unknown>;

/** One page of directory results. */
export interface SearchPage {
    rows: DirectoryRow[];
    total: number | null;
    pages: number | null;
}

/** Secrecy-safe error: carries a status code, never a URL or host. */
export class BrownbookClientError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'BrownbookClientError';
    }
}

export class BrownbookClient {
    private readonly getProxyUrl?: () => string | undefined;
    private readonly freshProxyUrl?: () => string | undefined;
    private readonly rotatingProxyUrl?: () => string | undefined;
    /** Cheapest route for third-party sites; undefined means "no proxy". */
    private readonly siteProxyUrl?: () => string | undefined;
    private readonly siteAttempts: number;
    private readonly siteDelayMs: number;
    private readonly delayMs: number;
    private readonly log?: (m: string) => void;
    /** Consecutive failed requests (resets on any served response). */
    private blockStorms = 0;
    private readonly traffic: Record<string, TrafficPhase> = {};

    private phase(name: string): TrafficPhase {
        this.traffic[name] ??= { requests: 0, failed: 0, wireBytes: 0, decodedBytes: 0 };
        return this.traffic[name]!;
    }

    private record(name: string, res: { headers?: Record<string, unknown>; body?: unknown }): void {
        const p = this.phase(name);
        p.requests += 1;
        const len = Number(res.headers?.['content-length']);
        if (Number.isFinite(len) && len > 0) p.wireBytes += len;
        p.decodedBytes += Buffer.byteLength(String(res.body ?? ''));
    }

    private recordFailure(name: string): void {
        const p = this.phase(name);
        p.requests += 1;
        p.failed += 1;
    }

    getTrafficReport(): TrafficReport {
        const phases = Object.fromEntries(Object.entries(this.traffic).map(([k, v]) => [k, { ...v }]));
        return {
            phases,
            totalRequests: Object.values(phases).reduce((sum, p) => sum + p.requests, 0),
            totalWireBytes: Object.values(phases).reduce((sum, p) => sum + p.wireBytes, 0),
            totalDecodedBytes: Object.values(phases).reduce((sum, p) => sum + p.decodedBytes, 0),
        };
    }

    /** One-line, host-free breakdown for the owner's cost diagnostics. */
    formatTrafficReport(): string {
        const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(2)} MB`;
        const r = this.getTrafficReport();
        const parts = Object.entries(r.phases)
            .sort((a, b) => b[1].decodedBytes - a[1].decodedBytes)
            .map(([name, p]) => `${name}: ${p.requests} req / ${mb(p.decodedBytes)}${p.failed ? ` (${p.failed} failed)` : ''}`);
        if (!parts.length) return 'Traffic — no requests yet.';
        return `Traffic — ${parts.join(' | ')} — total ${mb(r.totalDecodedBytes)} across ${r.totalRequests} requests.`;
    }

    constructor(opts: {
        getProxyUrl?: () => string | undefined;
        freshProxyUrl?: () => string | undefined;
        rotatingProxyUrl?: () => string | undefined;
        /**
         * Route for third-party business websites. Omit for a direct connection
         * (free); pass an identity factory only when the owner wants every
         * third-party page on a paid route too.
         */
        siteProxyUrl?: () => string | undefined;
        /** Attempts per third-party page (default 2: cheap route + rescue). */
        siteAttempts?: number;
        /** Pacing between third-party pages in ms (default 0). */
        siteDelayMs?: number;
        delayBetweenRequestsMs?: number;
        log?: (m: string) => void;
    } = {}) {
        this.getProxyUrl = opts.getProxyUrl;
        this.freshProxyUrl = opts.freshProxyUrl;
        this.rotatingProxyUrl = opts.rotatingProxyUrl;
        this.siteProxyUrl = opts.siteProxyUrl;
        this.siteAttempts = Math.max(1, opts.siteAttempts ?? 2);
        this.siteDelayMs = Math.max(0, opts.siteDelayMs ?? 0);
        this.delayMs = opts.delayBetweenRequestsMs ?? 400;
        this.log = opts.log;
    }

    /** True after several requests in a row produced nothing — callers stop enriching early. */
    isHardBlocked(): boolean {
        return this.blockStorms >= MAX_BLOCK_STORMS;
    }

    private proxyForAttempt(): string | undefined {
        return this.rotatingProxyUrl?.() ?? this.freshProxyUrl?.() ?? this.getProxyUrl?.();
    }

    /**
     * GET a small structured payload from the directory.
     * Retries on fresh identities with backoff; 4xx (other than 429) is
     * returned, not retried — the query itself needs fixing, not the route.
     */
    private async getJson<T>(path: string, phase: string): Promise<{ status: number; data: T | null }> {
        let lastErr: Error | undefined;
        for (let attempt = 1; attempt <= MAX_REQUEST_ATTEMPTS; attempt += 1) {
            if (this.delayMs && attempt > 1) await sleep(this.delayMs + Math.floor(Math.random() * 300));
            try {
                const res = await gotScraping({
                    url: `${APP_BASE}${path}`,
                    proxyUrl: this.proxyForAttempt(),
                    cookieJar: new CookieJar(),
                    timeout: { request: 30_000 },
                    retry: { limit: 0 },
                    throwHttpErrors: false,
                    useHeaderGenerator: true,
                    headers: { ...JSON_HEADERS, Referer: 'https://brownbook.net/' },
                });
                const status = res.statusCode ?? 0;
                const body = String(res.body || '');
                this.record(phase, res);
                if (body.length > MAX_DIRECTORY_RESPONSE_BYTES) {
                    throw new BrownbookClientError('Response too large', status);
                }
                if (status === 429 || status === 502 || status === 503) {
                    this.log?.(LogMessages.requestRetry);
                    lastErr = new BrownbookClientError('The source is busy', status, true);
                    await sleep(backoffMs(attempt));
                    continue;
                }
                this.blockStorms = 0;
                if (status !== 200) return { status, data: null };
                try {
                    return { status, data: JSON.parse(body) as T };
                } catch {
                    return { status, data: null };
                }
            } catch (e) {
                this.recordFailure(phase);
                lastErr = e instanceof Error ? e : new Error(String(e));
                await sleep(backoffMs(attempt));
            }
        }
        this.blockStorms += 1;
        throw lastErr || new BrownbookClientError('The source could not be reached', undefined, true);
    }

    /**
     * One page of business name matches for a keyword, optionally scoped to a
     * city and country. Pages are 1-based and carry 30 rows each.
     */
    async fetchSearchPage(opts: {
        keyword: string;
        countryCode?: string;
        city?: string;
        page: number;
    }): Promise<SearchPage> {
        const params = new URLSearchParams();
        params.set('name', opts.keyword);
        params.set('page', String(Math.max(1, opts.page)));
        if (opts.countryCode) params.set('country_code', opts.countryCode);
        if (opts.city) params.set('city', opts.city);
        const { status, data } = await this.getJson<{
            data?: DirectoryRow[];
            total?: number;
            pages?: number;
        }>(`/api/v1/businesses/endorsement/find?${params.toString()}`, 'directory');
        if (status === 404) return { rows: [], total: 0, pages: 0 };
        if (status !== 200 || !data) {
            throw new BrownbookClientError('The directory did not answer the search', status, true);
        }
        const rows = Array.isArray(data.data) ? data.data : [];
        return {
            rows,
            total: typeof data.total === 'number' ? data.total : null,
            pages: typeof data.pages === 'number' ? data.pages : null,
        };
    }

    /**
     * Full company profile for one business id. Returns the profile payload
     * (null when the business does not exist).
     */
    async fetchDetail(businessId: string): Promise<DirectoryRow | null> {
        const id = encodeURIComponent(businessId);
        const { status, data } = await this.getJson<{ data?: { metadata?: DirectoryRow } | null }>(
            `/api/v1/businesses/resource/${id}/cached/revision`,
            'directory',
        );
        if (status === 404) return null;
        if (status !== 200 || !data?.data?.metadata) {
            // Fall back to the live (uncached) profile before giving up.
            const retry = await this.getJson<{ data?: DirectoryRow | null }>(
                `/api/v1/businesses/resource/${id}`,
                'directory',
            );
            if (retry.status === 404) return null;
            if (retry.status !== 200 || !retry.data?.data) return null;
            return retry.data.data;
        }
        return data.data.metadata;
    }

    /** Public reviews for one business id (capped by the caller). */
    async fetchComments(businessId: string, page = 1): Promise<DirectoryRow[]> {
        const id = encodeURIComponent(businessId);
        const { status, data } = await this.getJson<{ data?: { data?: DirectoryRow[] } }>(
            `/api/v1/business/${id}/comments?page=${Math.max(1, page)}`,
            'directory',
        );
        if (status !== 200 || !data?.data) return [];
        return Array.isArray(data.data.data) ? data.data.data : [];
    }

    /**
     * Pick the identity for a third-party site attempt: the cheap route first
     * (no premium-identity cost, nothing spent when it does not exist), with the
     * premium identity reserved as the single rescue attempt.
     */
    private siteRoute(attempt: number, attempts: number): string | undefined {
        const cheap = this.siteProxyUrl ? this.siteProxyUrl() : this.rotatingProxyUrl?.();
        if (!this.siteProxyUrl || attempt < attempts) return cheap;
        return this.rotatingProxyUrl?.() ?? cheap;
    }

    /**
     * Fetch a third-party page (a business's own website). Fresh cookies per
     * request. Cost-aware by design: the cheap route is tried first and the
     * premium rotating identity is used only as the final rescue attempt,
     * attempts are few, responses are size-capped, and blocks here are
     * per-site noise that do NOT count toward the run abort.
     */
    async fetchSiteHtml(url: string): Promise<{ body: string; status: number }> {
        const attempts = Math.max(1, this.siteAttempts);
        let lastErr: Error | undefined;
        for (let attempt = 1; attempt <= attempts; attempt += 1) {
            if (this.siteDelayMs > 0) await sleep(this.siteDelayMs + Math.floor(Math.random() * 200));
            try {
                const res = await gotScraping({
                    url,
                    proxyUrl: this.siteRoute(attempt, attempts),
                    cookieJar: new CookieJar(),
                    timeout: { request: 12_000 },
                    retry: { limit: 0 },
                    throwHttpErrors: false,
                    useHeaderGenerator: true,
                    followRedirect: true,
                    headers: {
                        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                        'Accept-Language': 'en-US,en;q=0.9',
                    },
                });
                const status = res.statusCode ?? 0;
                const body = String(res.body || '');
                this.record('business sites', res);
                if (body.length > MAX_SITE_RESPONSE_BYTES) {
                    // Keep the head and the tail rather than losing the footer,
                    // where contact details almost always live.
                    return {
                        body: `${body.slice(0, SITE_HEAD_BYTES)}\n${body.slice(-SITE_TAIL_BYTES)}`,
                        status,
                    };
                }
                if (status === 403 || status === 429) {
                    this.log?.('That business website did not respond — moving on');
                    if (attempt < attempts) await sleep(600 * attempt);
                    lastErr = new BrownbookClientError('That business website did not respond', status, true);
                    continue;
                }
                return { body, status };
            } catch (e) {
                this.recordFailure('business sites');
                lastErr = e instanceof Error ? e : new Error(String(e));
                if (attempt < attempts) await sleep(600 * attempt);
            }
        }
        throw lastErr || new BrownbookClientError('Request failed', undefined, true);
    }
}

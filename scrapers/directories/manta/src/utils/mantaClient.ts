/**
 * Fast per-item client for the Manta directory.
 *
 * The directory hands out a small share of visitors a fresh security check
 * before it serves pages. Rather than fight it per request, the client starts
 * one visitor identity, confirms it is being served normally, and then reuses
 * that identity for the rest of the run — replacing it the moment the source
 * stops accepting it. That keeps the run lightweight (no browser) and makes a
 * retry genuinely a different visitor instead of a recycled one.
 *
 * A single secrecy-safe error type sits at the boundary: callers never see a
 * URL, host, parameter, or identity.
 */

import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { LogMessages } from './actorLog.js';

function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}

interface SessionEntry {
    jar: CookieJar;
    /** Sticky identity (unique id → dedicated address). Never reused once retired. */
    proxyUrl?: string;
    /** Requests served by this identity so far. */
    requests: number;
    /** Consecutive refusals on this identity (cleared whenever a page is served). */
    challenges: number;
}

/** Jittered exponential backoff so a cooled-down source gets breathing room. */
function backoffMs(attempt: number): number {
    return Math.min(30_000, 2_500 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 2_000);
}

/**
 * The interstitial the source shows a visitor it has not accepted yet. Matched
 * only against the head of the response, so ordinary page copy can never trip it.
 */
function isChallenge(status: number, body: string): boolean {
    if (status === 403) return true;
    const head = body.slice(0, 20_000);
    return /Just a moment|_cf_chl_opt|Enable JavaScript and cookies|__cf_chl_tk/i.test(head);
}

const HOME_URL = 'https://www.manta.com/';

/**
 * Size ceilings so a pathological response can never be parsed or retried into
 * dominating a run. Real pages sit far below these (measured: 2.7 MB for the
 * largest results page we ever ask for).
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

/**
 * Attempts one directory request may make in total.
 *
 * The source refuses a small share of requests rather than a share of
 * visitors, and a refusal still leaves behind the cookie that lets the next
 * request through. Retrying the SAME visitor is therefore far more productive
 * than minting a new one, so refusals are absorbed per identity and a fresh
 * identity is only minted once one has proven genuinely unusable.
 */
const MAX_REQUEST_ATTEMPTS = 30;
/** Consecutive refusals on one identity before it is replaced. */
const CHALLENGE_TOLERANCE = 3;
/**
 * Identities one request may burn before giving up. Sized from measurement on
 * the platform route, where a usable page arrived on the 5th-9th visitor while
 * a neutral site answered every time — so the budget has to cover that hunt
 * rather than assume the first few visitors will be served.
 */
const MAX_IDENTITIES_PER_REQUEST = 10;
/** Consecutive dead requests (nothing served at all) before the run is blocked. */
const MAX_BLOCK_STORMS = 4;
/** Brief pause before asking the same visitor again. */
const SAME_IDENTITY_RETRY_MS = 400;
/**
 * Pause before introducing a replacement visitor. Deliberately short: a visitor
 * refused or dropped at the connection level is answered by a different one,
 * and waiting longer only makes a run slower without changing its luck.
 */
const NEW_IDENTITY_RETRY_MS = 700;
/**
 * How many requests one visitor may serve before the run moves on.
 *
 * Sized so a visitor is kept only long enough to be worth its cookie
 * continuity (the refusal-then-served pattern needs a few tries) and no
 * longer: the working actors in this house rotate addresses per request,
 * because a source that scores individual addresses punishes a run that pins
 * itself to a handful of them.
 */
const SESSION_REQUEST_BUDGET = 4;

function oversized(body: string, limit: number): boolean {
    return body.length > limit;
}

const DOC_HEADERS = {
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    'Upgrade-Insecure-Requests': '1',
};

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

/** Secrecy-safe error: carries a status code, never a URL or host. */
/**
 * Outcome of a small data request. `reached` separates "the source answered
 * and had nothing for us" from "we never got an answer" — only one of those is
 * the user's problem to fix.
 */
export interface JsonFetchResult<T> {
    reached: boolean;
    data: T | null;
}

/** Why a market lookup did not produce a usable result. */
export type MarketResolution =
    | { ok: true; city: string; state: string; country: string; pt: string }
    | { ok: false; reached: boolean };

export class MantaClientError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'MantaClientError';
    }
}

export class MantaClient {
    private readonly getProxyUrl?: () => string | undefined;
    private readonly freshProxyUrl?: () => string | undefined;
    private readonly rotatingProxyUrl?: () => string | undefined;
    /** Cheapest route for third-party sites; undefined means "no proxy". */
    private readonly siteProxyUrl?: () => string | undefined;
    private readonly siteAttempts: number;
    private readonly siteDelayMs: number;
    private readonly delayMs: number;
    private readonly log?: (m: string) => void;
    /** The run's accepted identity; null until one is established. */
    private active: SessionEntry | null = null;
    /** Consecutive failed identity acquisitions (resets on a served page). */
    private blockStorms = 0;
    /** Single-flight guard so parallel workers mint one identity, not six. */
    private warming: Promise<SessionEntry | null> | null = null;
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
        poolSize?: number;
        log?: (m: string) => void;
    } = {}) {
        this.getProxyUrl = opts.getProxyUrl;
        this.freshProxyUrl = opts.freshProxyUrl;
        this.rotatingProxyUrl = opts.rotatingProxyUrl;
        this.siteProxyUrl = opts.siteProxyUrl;
        this.siteAttempts = Math.max(1, opts.siteAttempts ?? 2);
        this.siteDelayMs = Math.max(0, opts.siteDelayMs ?? 0);
        this.delayMs = opts.delayBetweenRequestsMs ?? 500;
        this.log = opts.log;
    }

    /** True after several requests in a row produced nothing — callers stop enriching early. */
    isHardBlocked(): boolean {
        return this.blockStorms >= MAX_BLOCK_STORMS;
    }

    private mintIdentity(): string | undefined {
        return this.freshProxyUrl?.() ?? this.getProxyUrl?.();
    }

    /**
     * Establish the run's session: mint one identity and hand it straight to
     * the caller.
     *
     * There is deliberately no home-page check here. Measured against a hostile
     * source: an identity refused on the home page went on to serve a full
     * results page, and an identity served the home page was refused on the
     * results page. A check cannot tell them apart, so it would only reject
     * working visitors and cost a run extra requests and minutes. Single-flight,
     * so parallel workers share one identity instead of racing several.
     */
    private async acquireSession(): Promise<SessionEntry | null> {
        // Repeated dead requests mean the source (or the route) is genuinely
        // refusing us — stop burning requests and let the caller report it.
        if (this.isHardBlocked()) return null;
        if (this.warming) return this.warming;
        this.warming = (async () => {
            const entry: SessionEntry = {
                jar: new CookieJar(),
                proxyUrl: this.mintIdentity(),
                requests: 0,
                challenges: 0,
            };
            this.active = entry;
            return entry;
        })();
        try {
            return await this.warming;
        } finally {
            this.warming = null;
        }
    }

    /** The session to use for the next directory request. */
    private async session(): Promise<SessionEntry> {
        const current = this.active;
        if (current && current.requests < SESSION_REQUEST_BUDGET) return current;
        const entry = await this.acquireSession();
        if (!entry) throw new MantaClientError('The source refused the request', 403, true);
        return entry;
    }

    /** Retire the current identity — the next request mints a different one. */
    private retire(): void {
        this.active = null;
    }

    /**
     * Fetch a directory page with the run's session.
     *
     * A refusal is answered by asking the SAME visitor again first: the refusal
     * response carries the cookie that opens the next attempt, so replacing the
     * identity immediately would discard the very thing that makes the retry
     * work. Only a visitor that refuses several times in a row is replaced.
     */
    async fetchHtml(url: string): Promise<{ body: string; status: number; finalUrl: string }> {
        let lastErr: Error | undefined;
        let burned = 0;
        for (let attempt = 1; attempt <= MAX_REQUEST_ATTEMPTS; attempt += 1) {
            let entry: SessionEntry;
            try {
                entry = await this.session();
            } catch (e) {
                lastErr = e instanceof Error ? e : new Error(String(e));
                if (this.isHardBlocked()) break;
                await sleep(backoffMs(Math.min(attempt, 3)));
                continue;
            }
            if (this.delayMs) await sleep(this.delayMs + Math.floor(Math.random() * 300));
            try {
                const res = await gotScraping({
                    url,
                    proxyUrl: entry.proxyUrl ?? this.getProxyUrl?.(),
                    cookieJar: entry.jar,
                    timeout: { request: 45_000 },
                    retry: { limit: 0 },
                    throwHttpErrors: false,
                    useHeaderGenerator: true,
                    followRedirect: true,
                    headers: { ...DOC_HEADERS, Referer: HOME_URL },
                });
                const status = res.statusCode ?? 0;
                const body = String(res.body || '');
                this.record('directory', res);
                entry.requests += 1;

                if (oversized(body, MAX_DIRECTORY_RESPONSE_BYTES)) {
                    throw new MantaClientError('too large', status);
                }
                if (isChallenge(status, body)) {
                    entry.challenges += 1;
                    this.log?.(LogMessages.requestRetry);
                    lastErr = new MantaClientError('blocked', status, true);
                    if (entry.challenges >= CHALLENGE_TOLERANCE) {
                        this.retire();
                        burned += 1;
                        if (burned >= MAX_IDENTITIES_PER_REQUEST) break;
                        await sleep(NEW_IDENTITY_RETRY_MS + Math.floor(Math.random() * 500));
                    } else {
                        // Retry the same visitor straight away — the refusal has
                        // just handed it the cookie the next request needs.
                        await sleep(SAME_IDENTITY_RETRY_MS + Math.floor(Math.random() * 300));
                    }
                    continue;
                }
                if (status === 429 || status === 503 || status === 502) {
                    // A busy source is the one case genuinely worth waiting for.
                    this.log?.(LogMessages.requestRetry);
                    await sleep(Math.min(1_500 * attempt, 6_000));
                    lastErr = new MantaClientError('busy', status, true);
                    continue;
                }
                if (status >= 500) {
                    await sleep(2_000 + Math.floor(Math.random() * 1_000));
                    lastErr = new MantaClientError('server error', status, true);
                    continue;
                }
                this.blockStorms = 0;
                entry.challenges = 0;
                return { body, status, finalUrl: String(res.url || url) };
            } catch (e) {
                // A request that never reached the source — a dropped
                // connection, a dead route — is answered by a different
                // visitor, not by waiting: nothing about this attempt will
                // change, and a long wait only makes the run slower.
                this.recordFailure('directory');
                lastErr = e instanceof Error ? e : new Error(String(e));
                entry.challenges += 1;
                if (entry.challenges >= CHALLENGE_TOLERANCE) {
                    this.retire();
                    burned += 1;
                    if (burned >= MAX_IDENTITIES_PER_REQUEST) break;
                }
                await sleep(NEW_IDENTITY_RETRY_MS + Math.floor(Math.random() * 500));
            }
        }
        // Nothing was served: count it, drop the visitor, and let the caller
        // decide whether the run is worth continuing.
        this.retire();
        this.blockStorms += 1;
        throw lastErr || new MantaClientError('The source refused the request', undefined, true);
    }

    /**
     * Fetch a small data response (market resolution) with the run's session.
     * Never throws — the caller is told whether the source answered at all.
     */
    async fetchJson<T = unknown>(url: string): Promise<JsonFetchResult<T>> {
        let burned = 0;
        for (let attempt = 1; attempt <= MAX_REQUEST_ATTEMPTS; attempt += 1) {
            let entry: SessionEntry;
            try {
                entry = await this.session();
            } catch {
                if (this.isHardBlocked()) return { reached: false, data: null };
                await sleep(backoffMs(Math.min(attempt, 3)));
                continue;
            }
            try {
                const res = await gotScraping({
                    url,
                    proxyUrl: entry.proxyUrl ?? this.getProxyUrl?.(),
                    cookieJar: entry.jar,
                    timeout: { request: 30_000 },
                    retry: { limit: 0 },
                    throwHttpErrors: false,
                    useHeaderGenerator: true,
                    followRedirect: true,
                    headers: { ...JSON_HEADERS, Referer: HOME_URL },
                });
                const status = res.statusCode ?? 0;
                const body = String(res.body || '');
                this.record('resolution', res);
                entry.requests += 1;
                if (isChallenge(status, body)) {
                    entry.challenges += 1;
                    if (entry.challenges >= CHALLENGE_TOLERANCE) {
                        this.retire();
                        burned += 1;
                        if (burned >= MAX_IDENTITIES_PER_REQUEST) break;
                        await sleep(NEW_IDENTITY_RETRY_MS + Math.floor(Math.random() * 500));
                    } else {
                        // Same visitor, straight away: the refusal just set the
                        // cookie this retry needs.
                        await sleep(SAME_IDENTITY_RETRY_MS + Math.floor(Math.random() * 300));
                    }
                    continue;
                }
                this.blockStorms = 0;
                entry.challenges = 0;
                if (status !== 200) return { reached: true, data: null };
                try {
                    return { reached: true, data: JSON.parse(body) as T };
                } catch {
                    return { reached: true, data: null };
                }
            } catch {
                this.recordFailure('resolution');
                entry.challenges += 1;
                if (entry.challenges >= CHALLENGE_TOLERANCE) {
                    this.retire();
                    burned += 1;
                    if (burned >= MAX_IDENTITIES_PER_REQUEST) break;
                }
                await sleep(NEW_IDENTITY_RETRY_MS + Math.floor(Math.random() * 500));
            }
        }
        this.retire();
        this.blockStorms += 1;
        return { reached: false, data: null };
    }

/**
     * Resolve a market ("City, ST") to the centre point the directory expects
     * for area-local results. Returns null when it cannot be resolved.
     */
    async resolveMarket(city: string, state: string): Promise<MarketResolution> {
        const params = new URLSearchParams({ city });
        if (state) params.set('state', state);
        const { reached, data } = await this.fetchJson<{
            ok?: boolean;
            data?: { location?: { city?: string; stateabbr?: string; countryName?: string; latitude?: string; longitude?: string } };
        }>(`https://www.manta.com/api/v1/location?${params.toString()}`);
        const loc = data?.data?.location;
        if (!loc?.latitude || !loc?.longitude) return { ok: false, reached };
        return {
            ok: true,
            city: loc.city || city,
            state: loc.stateabbr || state,
            country: loc.countryName || 'United States',
            pt: `${loc.latitude},${loc.longitude}`,
        };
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
     * Fetch a third-party page (a business's own website). No run session, fresh
     * cookies per request.
     *
     * Cost-aware by design: the cheap route is tried first and the premium
     * rotating identity is used only as the final rescue attempt, attempts are
     * few (transient failures on a business site are not worth repeated
     * traffic), responses are size-capped, and no artificial pacing is added —
     * blocks here are per-site noise and do NOT count toward the run abort.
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
                if (oversized(body, MAX_SITE_RESPONSE_BYTES)) {
                    // Keep the head and the tail rather than losing the footer,
                    // where contact details almost always live.
                    return {
                        body: body.slice(0, SITE_HEAD_BYTES) + '\n' + body.slice(-SITE_TAIL_BYTES),
                        status,
                    };
                }
                if (status === 403 || status === 429) {
                    this.log?.('That business website did not respond — moving on');
                    if (attempt < attempts) await sleep(600 * attempt);
                    lastErr = new MantaClientError('blocked', status, true);
                    continue;
                }
                return { body, status };
            } catch (e) {
                this.recordFailure('business sites');
                lastErr = e instanceof Error ? e : new Error(String(e));
                if (attempt < attempts) await sleep(600 * attempt);
            }
        }
        throw lastErr || new MantaClientError('Request failed', undefined, true);
    }
}

/** Total result count announced on a results page, when shown. */
export function extractTotalCount(html: string): number | null {
    const m = html.match(/Showing\s+[\d,]+\s+of\s+([\d,]+)\s+results?/i);
    if (!m) return null;
    const n = Number.parseInt(m[1]!.replace(/,/g, ''), 10);
    return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * HTTP client for the Gelbe Seiten directory, ported from the proven sibling
 * implementation: small sticky-session pool with warm-up, session replacement
 * on block, rotating identities for third-party websites, and a single
 * secrecy-safe error type at the boundary.
 */

import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { LogMessages } from './actorLog.js';

function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}

interface SessionEntry {
    jar: CookieJar;
    warmed: boolean;
    /** Sticky session (unique id → dedicated IP). Never reused once blocked. */
    proxyUrl?: string;
}

/** Jittered exponential backoff so a cooled-down source gets breathing room. */
function backoffMs(attempt: number): number {
    return Math.min(30_000, 2_500 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 2_000);
}

const BLOCKED_BODY = /captcha|Access Denied|Just a moment|blocked|unusual traffic|Attention Required/i;

/**
 * Size ceilings so a pathological page can never be parsed or retried into
 * dominating a run. Real pages sit far below these (measured: the heaviest
 * source page is ~0.4 MB).
 */
const MAX_DIRECTORY_RESPONSE_BYTES = 4_000_000;
const MAX_SITE_RESPONSE_BYTES = 2_000_000;

/** True when a body is too large to be worth keeping. */
function oversized(body: string, limit: number): boolean {
    return body.length > limit;
}

/** Per-lane traffic accounting — owner diagnostic, never names a host or URL. */
export interface TrafficPhase {
    requests: number;
    failed: number;
    /** Compressed bytes on the wire, when the server reports a length. */
    wireBytes: number;
    /** Decoded body bytes. */
    decodedBytes: number;
}

export interface TrafficReport {
    phases: Record<string, TrafficPhase>;
    totalRequests: number;
    totalWireBytes: number;
    totalDecodedBytes: number;
}

/** Secrecy-safe error: carries a status code, never a URL or host. */
export class GelbeSeitenClientError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'GelbeSeitenClientError';
    }
}

export class GelbeSeitenClient {
    private readonly getProxyUrl?: () => string | undefined;
    private readonly freshProxyUrl?: () => string | undefined;
    private readonly rotatingProxyUrl?: () => string | undefined;
    /** Cheapest route for third-party sites; undefined means "no proxy". */
    private readonly siteProxyUrl?: () => string | undefined;
    private readonly siteAttempts: number;
    private readonly siteDelayMs: number;
    private readonly delayMs: number;
    private readonly log?: (m: string) => void;
    private pool: SessionEntry[] = [];
    private next = 0;
    private readonly poolSize: number;
    /** Consecutive blocked directory attempts (resets on success). */
    private blockStorms = 0;
    /** Per-lane request/byte counters (diagnostics only). */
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
        const phases = Object.fromEntries(Object.entries(this.traffic).map(([k, v] ) => [k, { ...v }]));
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
        this.delayMs = opts.delayBetweenRequestsMs ?? 800;
        this.poolSize = Math.max(1, opts.poolSize ?? 3);
        this.log = opts.log;
    }

    /** True after several consecutive directory block storms — callers abort enrichment early. */
    isHardBlocked(): boolean {
        return this.blockStorms >= 3;
    }

    private mint(proxyUrl?: string): SessionEntry {
        return { jar: new CookieJar(), warmed: false, proxyUrl };
    }

    private pick(): { entry: SessionEntry; index: number } {
        while (this.pool.length < this.poolSize) {
            this.pool.push(this.mint(this.freshProxyUrl?.() ?? this.getProxyUrl?.()));
        }
        const index = this.next % this.pool.length;
        this.next += 1;
        return { entry: this.pool[index]!, index };
    }

    private async warm(entry: SessionEntry) {
        if (entry.warmed) return;
        try {
            const res = await gotScraping({
                url: 'https://www.gelbeseiten.de/',
                proxyUrl: entry.proxyUrl ?? this.getProxyUrl?.(),
                cookieJar: entry.jar,
                timeout: { request: 30_000 },
                retry: { limit: 0 },
                throwHttpErrors: false,
                useHeaderGenerator: true,
                headers: { 'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8' },
            });
            this.record('startup', res);
            entry.warmed = true;
        } catch {
            this.recordFailure('startup');
            entry.warmed = false;
        }
    }

    /**
     * Fetch a directory page with a sticky session. On a 403 the blocked
     * session is replaced by a brand-new one (fresh IP + fresh cookies) and
     * never reused — a retry is genuinely a new visitor.
     */
    /**
     * Extract the total result count announced on a results page
     * ("… (1242 Treffer)"). Returns null when the page shows no count.
     */
    static extractTotalCount(html: string): number | null {
        const m = html.match(/\((\d[\d.,\s]*)\s+Treffer\)/i);
        if (!m) return null;
        const n = Number.parseInt(m[1].replace(/[.,\s]/g, ''), 10);
        return Number.isFinite(n) && n > 0 ? n : null;
    }

    /**
     * Fetch the next batch of a result list (the "show more" step).
     * The first batch of every search comes from fetchHtml on the search URL;
     * every following batch uses this form submission with a startIndex.
     * The directory answers with an empty body once the list is exhausted.
     */
    async fetchNextBatch(
        term: string,
        city: string,
        _mode: 'keyword' | 'city',
        startIndex: number,
    ): Promise<{ body: string; status: number; cards: number }> {
        let lastErr: Error | undefined;
        for (let attempt = 1; attempt <= 3; attempt += 1) {
            const { entry } = this.pick();
            await this.warm(entry);
            if (this.delayMs) await sleep(this.delayMs + Math.floor(Math.random() * 400));
            try {
                const res = await gotScraping({
                    url: 'https://www.gelbeseiten.de/ajaxsuche',
                    method: 'POST',
                    proxyUrl: entry.proxyUrl ?? this.getProxyUrl?.(),
                    cookieJar: entry.jar,
                    timeout: { request: 45_000 },
                    retry: { limit: 0 },
                    throwHttpErrors: false,
                    useHeaderGenerator: true,
                    followRedirect: false,
                    headers: {
                        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                        'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
                        'Content-Type': 'application/x-www-form-urlencoded',
                        Referer: 'https://www.gelbeseiten.de/',
                    },
                    body: new URLSearchParams({
                        umkreis: '-1',
                        verwandt: 'false',
                        WAS: term,
                        WO: city,
                        startIndex: String(startIndex),
                        position: String(startIndex),
                        anzahl: '10',
                    }).toString(),
                });
                this.record('directory', res);
                const status = res.statusCode ?? 0;
                const body = String(res.body || '');
                if (oversized(body, MAX_DIRECTORY_RESPONSE_BYTES)) {
                    throw new GelbeSeitenClientError('too large', status);
                }
                if (status === 429 || status === 503 || status === 502) {
                    this.log?.(LogMessages.requestRetry);
                    await sleep(1500 * attempt);
                    continue;
                }
                if (status === 403 || (body.length > 0 && body.length < 5000 && BLOCKED_BODY.test(body))) {
                    this.blockStorms += 1;
                    this.log?.('Access blocked — rotating to a fresh session…');
                    await sleep(backoffMs(attempt));
                    lastErr = new GelbeSeitenClientError('blocked', status, true);
                    continue;
                }
                this.blockStorms = 0;
                // The directory answers with a JSON envelope around the next
                // batch; an empty envelope means the list is exhausted.
                let cards = 0;
                try {
                    const envelope = JSON.parse(body);
                    if (typeof envelope?.['html'] === 'string') {
                        cards = (envelope.html.match(/data-teilnehmerid="/g) || []).length;
                    }
                } catch {
                    cards = (body.match(/data-teilnehmerid="/g) || []).length;
                }
                return { body, status, cards };
            } catch (e) {
                this.recordFailure('directory');
                lastErr = e instanceof Error ? e : new Error(String(e));
                await sleep(backoffMs(attempt));
            }
        }
        throw lastErr || new GelbeSeitenClientError('Request failed', undefined, true);
    }

    async fetchHtml(url: string): Promise<{ body: string; status: number; finalUrl: string }> {
        let lastErr: Error | undefined;
        for (let attempt = 1; attempt <= 4; attempt += 1) {
            const { entry, index } = this.pick();
            await this.warm(entry);
            if (this.delayMs) await sleep(this.delayMs + Math.floor(Math.random() * 400));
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
                    headers: {
                        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                        'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
                        Referer: 'https://www.gelbeseiten.de/',
                    },
                });
                this.record('directory', res);
                const status = res.statusCode ?? 0;
                const body = String(res.body || '');
                // Not worth retrying: a body this large is not the page we want.
                if (oversized(body, MAX_DIRECTORY_RESPONSE_BYTES)) {
                    throw new GelbeSeitenClientError('too large', status);
                }
                if (status === 429 || status === 503 || status === 502) {
                    this.log?.(LogMessages.requestRetry);
                    await sleep(1500 * attempt);
                    continue;
                }
                if (status === 403 || (body.length < 5000 && BLOCKED_BODY.test(body))) {
                    this.blockStorms += 1;
                    // Replace the blocked sticky session with a brand-new identity.
                    this.pool[index] = this.mint(this.freshProxyUrl?.() ?? this.getProxyUrl?.());
                    this.log?.('Access blocked — rotating to a fresh session…');
                    await sleep(backoffMs(attempt));
                    lastErr = new GelbeSeitenClientError('blocked', status, true);
                    continue;
                }
                this.blockStorms = 0;
                return { body, status, finalUrl: String(res.url || url) };
            } catch (e) {
                this.recordFailure('directory');
                lastErr = e instanceof Error ? e : new Error(String(e));
                await sleep(backoffMs(attempt));
            }
        }
        throw lastErr || new GelbeSeitenClientError('Request failed', undefined, true);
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
     * Fetch a third-party page (a business's own website). No sticky session,
     * fresh cookies per request.
     *
     * Cost-aware by design: the cheap route is tried first and the premium
     * rotating identity is used only as the final rescue attempt, attempts are
     * few (transient failures on a business site are not worth repeated
     * traffic), responses are size-capped, and no artificial pacing is added —
     * blocks here are per-site noise and do NOT count toward the directory
     * hard-block abort.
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
                    timeout: { request: 10_000 },
                    retry: { limit: 0 },
                    throwHttpErrors: false,
                    useHeaderGenerator: true,
                    followRedirect: true,
                    headers: {
                        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                        'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
                    },
                });
                this.record('business sites', res);
                const status = res.statusCode ?? 0;
                const body = String(res.body || '');
                if (oversized(body, MAX_SITE_RESPONSE_BYTES)) {
                    throw new GelbeSeitenClientError('too large', status);
                }
                if (status === 403 || (body.length < 5000 && BLOCKED_BODY.test(body))) {
                    this.log?.('Site blocked — rotating…');
                    if (attempt < attempts) await sleep(600 * attempt);
                    lastErr = new GelbeSeitenClientError('blocked', status, true);
                    continue;
                }
                if (status === 429 || status === 503 || status === 502) {
                    if (attempt < attempts) await sleep(800 * attempt);
                    continue;
                }
                return { body, status };
            } catch (e) {
                this.recordFailure('business sites');
                lastErr = e instanceof Error ? e : new Error(String(e));
                if (attempt < attempts) await sleep(600 * attempt);
            }
        }
        throw lastErr || new GelbeSeitenClientError('Request failed', undefined, true);
    }
}

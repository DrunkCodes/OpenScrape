/**
 * Collection client for the pro directory.
 *
 * A sticky session pool keeps each slot's identity and cookie state paired, so
 * a warm visitor is reused for its whole lifetime; a slot that starts getting
 * pushback is retired and replaced with a fresh one, then the page is retried.
 * Requests are served over the browser-equivalent transport the directory
 * accepts on US residential connections.
 *
 * Error hygiene: failures surface only as the fixed sentences in
 * utils/safeLog.ts. Raw transport errors, addresses, and route details never
 * leave this class.
 */
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { FailureMessages, safeFailureMessage } from './safeLog.js';
import { sleep } from './concurrency.js';
import { parseCategoryIndex, type CatalogueEntry } from './mapping.js';
import { SITE_ORIGIN } from './slugs.js';

const MAX_ATTEMPTS = 5;
const PAGE_TIMEOUT_MS = 30_000;
/** Business sites are best-effort: a slow host must never hold up a row. */
const SITE_TIMEOUT_MS = 8_000;
/** Contact pages are secondary sources — they get an even tighter budget. */
export const CONTACT_TIMEOUT_MS = 6_000;
const MAX_PAGE_BYTES = 4_000_000;
const MAX_SITE_BYTES = 600_000;

const BROWSER_HEADERS: Record<string, string> = {
    'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
};

export interface FetchOutcome {
    /** True when the page was retrieved and can be read. */
    ok: boolean;
    status: number;
    body: string;
    /** True when the page does not exist — a real answer, never retried. */
    missing: boolean;
    /** True when every attempt was pushed back by the source. */
    blocked: boolean;
    finalUrl: string;
}

export interface AngiClientOptions {
    /** Returns a sticky route URL for a new pool slot (called once per slot). */
    getProxyUrl?: () => string | Promise<string | undefined>;
    /** Fresh route for a retired slot. */
    freshProxyUrl?: () => string | Promise<string | undefined>;
    poolSize?: number;
    delayBetweenRequestsMs?: number;
    log?: (message: string) => void;
}

interface PoolSlot {
    jar: CookieJar;
    proxyUrl?: string;
    strikes: number;
}

/** Paths that tell us the visitor is being pushed back rather than served. */
function looksLikePushback(body: string, status: number): boolean {
    if (status === 403 || status === 429 || status === 451) return true;
    if (!body) return true;
    if (body.length < 900) return true;
    return /just a moment|challenge-platform|cf-chl-bypass|captcha-delivery|attention required|checking your browser/i.test(
        body.slice(0, 20_000),
    );
}

export class AngiClient {
    private readonly getProxyUrlFn?: () => string | Promise<string | undefined>;
    private readonly freshProxyUrlFn?: () => string | Promise<string | undefined>;
    private readonly poolSize: number;
    private readonly delayMs: number;
    private readonly log?: (message: string) => void;

    private pool: PoolSlot[] = [];
    private cursor = 0;
    private catalogue: CatalogueEntry[] | null = null;

    totalRequests = 0;

    constructor(options: AngiClientOptions = {}) {
        this.getProxyUrlFn = options.getProxyUrl;
        this.freshProxyUrlFn = options.freshProxyUrl ?? options.getProxyUrl;
        this.poolSize = Math.max(1, options.poolSize ?? 6);
        this.delayMs = Math.max(0, options.delayBetweenRequestsMs ?? 250);
        this.log = options.log;
    }

    private async ensurePool(): Promise<void> {
        while (this.pool.length < this.poolSize) {
            this.pool.push({
                jar: new CookieJar(),
                proxyUrl: await this.getProxyUrlFn?.(),
                strikes: 0,
            });
        }
    }

    private async pickSlot(): Promise<PoolSlot> {
        await this.ensurePool();
        const slot = this.pool[this.cursor % this.pool.length] ?? this.pool[0];
        this.cursor += 1;
        return slot;
    }

    private async retireSlot(slot: PoolSlot): Promise<void> {
        slot.jar = new CookieJar();
        slot.strikes = 0;
        slot.proxyUrl = await this.freshProxyUrlFn?.();
    }

    /** Polite spacing between requests — skipped for the very first one. */
    private async pause(): Promise<void> {
        if (this.delayMs <= 0) return;
        if (this.totalRequests === 0) return;
        await sleep(this.delayMs + Math.floor(Math.random() * 250));
    }

    private static text(response: { body: unknown }): string {
        const body = response.body;
        if (typeof body === 'string') return body;
        if (Buffer.isBuffer(body)) return body.toString('utf-8');
        return String(body ?? '');
    }

    /** One request on one slot. Never throws; classifies what came back. */
    private async attemptRequest(url: string, slot: PoolSlot): Promise<FetchOutcome> {
        await this.pause();

        try {
            this.totalRequests += 1;
            const response = await gotScraping({
                url,
                proxyUrl: slot.proxyUrl,
                http2: true,
                headers: { ...BROWSER_HEADERS, Referer: `${SITE_ORIGIN}/` },
                useHeaderGenerator: true,
                cookieJar: slot.jar,
                timeout: { request: PAGE_TIMEOUT_MS },
                retry: { limit: 0 },
                throwHttpErrors: false,
                followRedirect: true,
                responseType: 'text',
            });

            const status = response.statusCode ?? 0;
            let body = AngiClient.text(response);
            if (body.length > MAX_PAGE_BYTES) body = body.slice(0, MAX_PAGE_BYTES);
            const finalUrl = String(response.url || url);

            if (status === 404 || status === 410) {
                return { ok: false, status, body, missing: true, blocked: false, finalUrl };
            }

            if (looksLikePushback(body, status)) {
                slot.strikes += 1;
                if (slot.strikes >= 2) await this.retireSlot(slot);
                return { ok: false, status, body, missing: false, blocked: true, finalUrl };
            }

            if (status >= 400) {
                return { ok: false, status, body, missing: false, blocked: true, finalUrl };
            }

            slot.strikes = Math.max(0, slot.strikes - 1);
            return { ok: true, status, body, missing: false, blocked: false, finalUrl };
        } catch (err) {
            // Never propagate raw transport errors (they embed addresses).
            safeFailureMessage(err);
            slot.strikes += 1;
            return { ok: false, status: 0, body: '', missing: false, blocked: true, finalUrl: url };
        }
    }

    /**
     * Retrieve one directory page. Never throws: the outcome describes what
     * happened so callers can tell "missing" apart from "busy".
     *
     * The first try goes alone; once it fails, the retries are HEDGED — two
     * fresh slots race the same page and the first usable answer wins. A single
     * slow or blocked exit therefore costs one attempt, not the whole budget.
     */
    async fetchPage(url: string): Promise<FetchOutcome> {
        let tried = 0;
        let lastBlocked = false;

        while (tried < MAX_ATTEMPTS) {
            const wave = Math.min(tried === 0 ? 1 : 2, MAX_ATTEMPTS - tried);
            tried += wave;

            const results = await Promise.all(
                Array.from({ length: wave }, async () => this.attemptRequest(url, await this.pickSlot())),
            );

            const ok = results.find((result) => result.ok);
            if (ok) return ok;

            const missing = results.find((result) => result.missing);
            if (missing) return missing;

            if (results.some((result) => result.blocked)) {
                lastBlocked = true;
                this.log?.('The source is limiting this run — switching to a fresh connection…');
            }

            if (tried < MAX_ATTEMPTS) await sleep(600 + 400 * tried);
        }

        return {
            ok: false,
            status: lastBlocked ? 0 : 404,
            body: '',
            missing: false,
            blocked: lastBlocked,
            finalUrl: url,
        };
    }

    /** Retrieve the published trade list, cached for the whole run. */
    async fetchCatalogue(): Promise<CatalogueEntry[]> {
        if (this.catalogue) return this.catalogue;
        const outcome = await this.fetchPage(`${SITE_ORIGIN}/nearme/`);
        if (!outcome.ok) throw new Error(FailureMessages.busyFinal);
        this.catalogue = parseCategoryIndex(outcome.body);
        return this.catalogue;
    }

    /**
     * Best-effort retrieval of a business's own website for lead details.
     * Returns null on any failure — callers treat that as "no details found".
     */
    async fetchSiteHtml(url: string, timeoutMs = SITE_TIMEOUT_MS): Promise<string | null> {
        try {
            const slot = await this.pickSlot();
            const response = await gotScraping({
                url,
                proxyUrl: slot.proxyUrl,
                http2: true,
                headers: {
                    'User-Agent': BROWSER_HEADERS['User-Agent'],
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language': BROWSER_HEADERS['Accept-Language'],
                },
                useHeaderGenerator: true,
                timeout: { request: timeoutMs },
                retry: { limit: 0 },
                throwHttpErrors: false,
                followRedirect: true,
                responseType: 'text',
            });
            if ((response.statusCode ?? 0) >= 400) return null;
            const body = AngiClient.text(response);
            return body.length > MAX_SITE_BYTES ? body.slice(0, MAX_SITE_BYTES) : body;
        } catch {
            return null;
        }
    }
}

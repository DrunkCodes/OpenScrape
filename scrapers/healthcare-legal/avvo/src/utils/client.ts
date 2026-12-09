// ============================================================================
// HTTP Client - one sticky browsing identity per run
//
// A single client instance is one browsing identity: a shared cookie jar plus
// a sticky proxy session (one stable exit address). Only a challenged
// response rotates the session, and rotation always keeps the cookie jar —
// the proven behaviour for this source.
//
// SECRECY RULE: every failure leaves this file as a fixed, user-facing
// sentence. Error objects from the HTTP library embed full URLs (which embed
// proxy credentials) — they are caught here and replaced before they can ever
// reach a log, the dataset, a webhook, or the run summary. Never log `error`.
// ============================================================================

import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';

export interface FetchOptions {
    headers?: Record<string, string>;
    timeout?: number;
    maxRetries?: number;
}

export interface FetchResult {
    statusCode: number;
    body: string;
    url: string;
}

/**
 * Fixed, user-facing failure sentences. Status codes, hosts, parameters and
 * proxy credentials never appear in any of them.
 */
export const ClientMessages = {
    networkFailed: 'A network problem occurred — retrying…',
    busy: 'Busy — retrying shortly…',
    connectionTrouble: 'Connection trouble — refreshing the connection…',
    credentialsRejected: 'Connection credentials were rejected — check the proxy configuration for this run.',
    gaveUp: 'Collection could not complete for this item after several retries.',
} as const;

export interface ClientStats {
    /** Successful responses. */
    ok: number;
    /** Challenged / throttled responses. */
    blocked: number;
    /** Attempts that produced no response at all. */
    network: number;
    /** Total retry attempts made after a failure. */
    retries: number;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * One fixed, user-facing sentence per failure class. This is the only
 * diagnosability the log gets — never a status code, host, or error object —
 * but the classes are distinct enough to tell a refused connection apart from
 * a challenged one at a glance.
 */
function describeFailure(result: FetchResult): string {
    if (result.statusCode === 0) return ClientMessages.networkFailed;
    if (result.statusCode === 407) return ClientMessages.credentialsRejected;
    if (result.statusCode >= 500) return ClientMessages.connectionTrouble;
    return ClientMessages.busy;
}

function hostOf(url: string): string {
    try {
        return new URL(url).host;
    } catch {
        return '';
    }
}

export interface HttpClientOptions {
    /** Supplies the proxy URL for the current sticky session (never logged). */
    getProxyUrl?: () => Promise<string | undefined>;
    /** Called when a challenged response means the session must be re-minted. */
    rotateSession?: () => void;
    /**
     * Allow the run to abandon its proxy session for a direct route when the
     * proxy path keeps failing.
     *
     * Off by default and deliberately so: on the platform the container's own
     * network address is never a viable route for this source, so switching to
     * it mid-run guarantees that every remaining task is blocked. Rotation —
     * not route switching — is the cure for a burned session. Local dev can opt
     * in for convenience.
     */
    directFallback?: boolean;
    /** Minimum gap between consecutive requests on this browsing session. */
    minRequestGapMs?: number;
    /** Consecutive challenged responses before a direct fallback is adopted. */
    fallbackAfterBlocked?: number;
    log?: (message: string) => void;
}

export class HttpClient {
    private cookieJar: CookieJar = new CookieJar();
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly rotateSession?: () => void;
    private readonly directFallback: boolean;
    private readonly minRequestGapMs: number;
    private readonly fallbackAfterBlocked: number;
    private readonly reprobeAfterSuccesses = 20;
    private readonly log?: (message: string) => void;

    private consecutiveBlocked = 0;
    private consecutiveProxyFailures = 0;
    private usingDirectRoute = false;
    private directSuccesses = 0;
    private paceUntil = 0;
    private lastUrl?: string;
    private lastProxyUrl?: string;

    /** Outcome counters — numbers only, no addresses, safe to inspect. */
    readonly stats: ClientStats = { ok: 0, blocked: 0, network: 0, retries: 0 };

    constructor(options: HttpClientOptions = {}) {
        this.getProxyUrl = options.getProxyUrl;
        this.rotateSession = options.rotateSession;
        this.directFallback = options.directFallback === true;
        this.minRequestGapMs = options.minRequestGapMs ?? 450;
        this.fallbackAfterBlocked = options.fallbackAfterBlocked ?? 4;
        this.log = options.log;
    }

    /**
     * Rotate the session. Matching the proven method exactly: a challenge
     * burns the exit address, not the cookie identity — the cookie jar
     * (warmup and challenge cookies) persists across rotations, and only the
     * proxy session is re-minted. The jar reference is never cleared while
     * parallel workers may be mid-flight.
     */
    private resetSession(): void {
        this.rotateSession?.();
    }

    /**
     * Space requests on this browsing identity so a burst never looks like a
     * machine. This is the one thing the proven method does that a raw
     * parallel pipeline skips — reliability first, concurrency second.
     */
    private async pace(): Promise<void> {
        const now = Date.now();
        const wait = this.paceUntil - now;
        this.paceUntil = Math.max(now, this.paceUntil) + this.minRequestGapMs + Math.random() * 150;
        if (wait > 0) await sleep(wait);
    }

    /**
     * A browser sends a referer for in-site navigation. Sending one makes a
     * follow-up visit indistinguishable from a click-through; sending none on
     * every page is itself a signal.
     */
    private refererFor(url: string): string | undefined {
        if (!this.lastUrl) return undefined;
        if (hostOf(this.lastUrl) !== hostOf(url)) return undefined;
        return this.lastUrl;
    }

    /**
     * Fetch a page as text. All errors are swallowed into a FetchResult with a
     * zero status — callers see only status codes and body sizes, never error
     * objects or URLs.
     */
    async fetch(url: string, options?: FetchOptions): Promise<FetchResult> {
        await this.pace();

        const proxyUrl = this.usingDirectRoute
            ? undefined
            : await this.getProxyUrl?.().catch(() => undefined);
        if (proxyUrl) this.lastProxyUrl = proxyUrl;

        try {
            // Capture the jar reference once: rotation swaps the reference
            // atomically, so a concurrent reset never tears this request's jar.
            const cookieJar = this.cookieJar;
            const referer = this.refererFor(url);

            const response: any = await gotScraping({
                url,
                cookieJar,
                headerGeneratorOptions: {
                    browsers: [{ name: 'chrome', minVersion: 120 }],
                    devices: ['desktop'],
                    operatingSystems: ['windows'],
                },
                headers: {
                    'accept-language': 'en-US,en;q=0.9',
                    'sec-fetch-dest': 'document',
                    'sec-fetch-mode': 'navigate',
                    'sec-fetch-site': referer ? 'same-origin' : 'none',
                    'sec-fetch-user': '?1',
                    'upgrade-insecure-requests': '1',
                    ...(referer ? { referer } : {}),
                    ...options?.headers,
                },
                timeout: { request: options?.timeout || 45_000 },
                followRedirect: true,
                https: { rejectUnauthorized: true },
                // Match the proven clients: got's internal retries and
                // HTTP-error throws are disabled here — a 403/429 must be
                // returned as a status code, not thrown as a network error.
                throwHttpErrors: false,
                retry: { limit: 0 },
                ...(proxyUrl ? { proxyUrl } : {}),
            });

            const statusCode = Number(response.statusCode) || 0;
            if (statusCode === 0) this.stats.network += 1;
            else if (statusCode === 200) this.stats.ok += 1;
            else this.stats.blocked += 1;

            this.lastUrl = response.url || url;

            return {
                statusCode,
                body: response.body,
                url: response.url,
            };
        } catch {
            // Never surface the error object — it embeds URLs and possibly
            // proxy credentials. The caller logs a fixed sentence instead.
            this.stats.network += 1;
            return { statusCode: 0, body: '', url };
        }
    }

    /**
     * Track challenged spells so a persistently bad connection path can fall
     * back to the other one — but only when a fallback is genuinely allowed.
     *
     * Switching requires several *consecutive* failures, so a single hiccup
     * never flip-flops the path request-to-request.
     */
    private noteResult(blocked: boolean): void {
        if (!blocked) {
            this.consecutiveBlocked = 0;
            this.consecutiveProxyFailures = 0;
            if (this.usingDirectRoute) {
                this.directSuccesses += 1;
                if (this.directSuccesses >= this.reprobeAfterSuccesses) {
                    this.usingDirectRoute = false;
                    this.directSuccesses = 0;
                    this.log?.('Connection strategy re-probed.');
                }
            }
            return;
        }

        this.consecutiveBlocked += 1;

        if (this.usingDirectRoute) {
            // Rotation is the cure here too; no third path exists.
            this.consecutiveBlocked = 0;
            return;
        }

        if (!this.directFallback) return;

        this.consecutiveProxyFailures += 1;
        if (this.consecutiveProxyFailures >= this.fallbackAfterBlocked) {
            this.usingDirectRoute = true;
            this.consecutiveBlocked = 0;
            this.consecutiveProxyFailures = 0;
            this.directSuccesses = 0;
            this.log?.('Connection issue — switching connection strategy…');
        }
    }

    /**
     * Fetch with retry. A challenged response rotates the session (fresh exit
     * address for the next attempt) before retrying — a burned session is
     * never reused, matching the proven rotation pattern.
     */
    async fetchWithRetry(url: string, options?: FetchOptions): Promise<FetchResult> {
        const maxRetries = options?.maxRetries ?? 4;
        let lastResult: FetchResult = { statusCode: 0, body: '', url };

        for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
            if (attempt > 0) {
                this.stats.retries += 1;
                // Short, growing backoff — a burned address is replaced
                // immediately rather than waited out.
                await sleep(700 * attempt + Math.random() * 700);
            }

            lastResult = await this.fetch(url, options);

            const blocked = this.isBlocked(lastResult);
            this.noteResult(blocked);

            if (blocked && attempt < maxRetries) {
                this.log?.(describeFailure(lastResult));
                this.resetSession();
                continue;
            }

            return lastResult;
        }

        return lastResult;
    }

    /**
     * A challenged, throttled, refused, empty, or erroring response.
     * 404 is deliberately excluded — a page that genuinely does not exist is
     * not worth another attempt.
     */
    private isBlocked(result: FetchResult): boolean {
        if (result.statusCode === 0) return true;
        if (result.statusCode === 403 || result.statusCode === 429) return true;
        if (result.statusCode === 407 || result.statusCode === 408) return true;
        if (result.statusCode >= 500) return true;
        if (result.statusCode === 200 && result.body.length > 0 && result.body.length < 500) {
            return true;
        }
        return false;
    }

    /**
     * Proxy-aware fetch of a firm's own website (contact enrichment).
     * Returns the HTML or null on failure — never throws.
     */
    async fetchWebsiteHtml(websiteUrl: string): Promise<string | null> {
        try {
            const result = await this.fetch(websiteUrl, { timeout: 12_000 });
            if (result.statusCode >= 400 || result.statusCode === 0) return null;
            return result.body.length ? result.body : null;
        } catch {
            return null;
        }
    }

    /** Diagnostics for local dev only — counts, never addresses. */
    describeStats(): string {
        return `Attempts: ${this.stats.ok} ok, ${this.stats.blocked} challenged, ${this.stats.network} unreachable, ${this.stats.retries} retried${
            this.directFallback ? ` (fallback ${this.usingDirectRoute ? 'active' : 'idle'})` : ''
        }${this.lastProxyUrl ? '' : ' (no proxy configured)'}`;
    }
}

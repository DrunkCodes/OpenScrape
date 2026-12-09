/**
 * Collection client.
 *
 * Talks to the marketplace over the configured connection and returns the
 * structured payload embedded in each document. Every failure is normalized
 * into a small, user-safe reason code — the client never surfaces a URL, host,
 * query parameter, or raw error text.
 */

import { gotScraping } from 'got-scraping';
import { intFromEnv, type Pacer } from './utils/pool.js';

export type FailureReason = 'not_found' | 'rate_limited' | 'challenge' | 'unavailable' | 'invalid_input';

/** Normalized failure. Deliberately carries no URL or raw provider message. */
export class CollectionError extends Error {
    constructor(
        public readonly reason: FailureReason,
        public readonly statusCode?: number,
    ) {
        super(reason);
        this.name = 'CollectionError';
    }
}

export interface CollectionClientOptions {
    /** Returns a connection URL, rotated when the previous one stops working. */
    getProxyUrl?: () => Promise<string | undefined>;
    maxRetries?: number;
    /** Shared run-wide spacer, so parallel work stays inside one pace band. */
    pacer?: Pacer;
    /** Give up on a stalled lookup after this long and try again. */
    timeoutMs?: number;
    /** Called when the client is about to retry after a temporary setback. */
    onRetry?: () => void;
    /** Called after a clean response, so the shared spacer can reclaim speed. */
    onSuccess?: () => void;
    /** Called when the source signals pressure, so the shared spacer widens. */
    onBusy?: () => void;
    /**
     * Cap on lookups in flight across the whole run, whatever flow asked for
     * them. Keeps the combined total inside the band where connections return
     * promptly instead of being told to back off.
     */
    maxInFlight?: number;
}

/** A stalled lookup is dropped quickly so one slow connection cannot stall a run. */
export const DEFAULT_TIMEOUT_MS = intFromEnv('COLLECTION_TIMEOUT_MS', 15_000);

/** Run-wide ceiling on simultaneous lookups, whatever flow asked for them. */
export const MAX_IN_FLIGHT = intFromEnv('COLLECTION_MAX_IN_FLIGHT', 20);

const DEFAULT_HEADERS: Record<string, string> = {
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
};

const CHALLENGE_MARKERS = ['captcha-container', 'class="captcha"', 'challenge-platform'];

function looksLikeChallenge(body: string): boolean {
    if (CHALLENGE_MARKERS.some((marker) => body.includes(marker))) return true;
    // Small body that only says "blocked" is a block page, not real content.
    return body.length < 5_000 && body.toLowerCase().includes('blocked');
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export class CollectionClient {
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly pacer?: Pacer;
    private readonly timeoutMs: number;
    private readonly onRetry?: () => void;
    private readonly onSuccess?: () => void;
    private readonly onBusy?: () => void;
    private readonly maxInFlight: number;
    private inFlight = 0;
    private readonly waiters: Array<() => void> = [];

    constructor(options: CollectionClientOptions = {}) {
        this.getProxyUrl = options.getProxyUrl;
        this.maxRetries = Math.max(1, options.maxRetries ?? 3);
        this.pacer = options.pacer;
        this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
        this.onRetry = options.onRetry;
        this.onSuccess = options.onSuccess;
        this.onBusy = options.onBusy;
        this.maxInFlight = Math.max(1, options.maxInFlight ?? MAX_IN_FLIGHT);
    }

    /** Reserve one in-flight slot, waiting for the run-wide ceiling to clear. */
    private async acquire(): Promise<void> {
        while (this.inFlight >= this.maxInFlight) {
            await new Promise<void>((resolve) => this.waiters.push(resolve));
        }
        this.inFlight += 1;
    }

    /** Release an in-flight slot and wake the next waiting worker. */
    private release(): void {
        this.inFlight -= 1;
        this.waiters.shift()?.();
    }

    /**
     * Fetch one document and return its body text.
     * Throws a normalized {@link CollectionError} on any failure.
     */
    async getDocument(url: string): Promise<string> {
        let lastReason: FailureReason = 'unavailable';

        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            await this.acquire();
            let released = false;
            try {
                // One shared spacer for the whole run, whichever flow is asking.
                await this.pacer?.wait();

                const proxyUrl = await this.getProxyUrl?.();
                const response = await gotScraping({
                    url,
                    method: 'GET',
                    headers: DEFAULT_HEADERS,
                    ...(proxyUrl ? { proxyUrl } : {}),
                    timeout: { request: this.timeoutMs },
                    responseType: 'text',
                    throwHttpErrors: false,
                    followRedirect: true,
                    retry: { limit: 0 },
                });

                const status = response.statusCode ?? 0;
                const body = (response.body as string) ?? '';

                if (status === 404) throw new CollectionError('not_found', status);
                if (status === 400 || status === 422) throw new CollectionError('invalid_input', status);
                if (status === 429) {
                    lastReason = 'rate_limited';
                    throw new CollectionError('rate_limited', status);
                }
                if (status === 403 || status === 401) {
                    lastReason = 'challenge';
                    throw new CollectionError('challenge', status);
                }
                if (status >= 500) {
                    lastReason = 'unavailable';
                    throw new CollectionError('unavailable', status);
                }
                if (status >= 400) throw new CollectionError(lastReason, status);

                if (looksLikeChallenge(body)) {
                    lastReason = 'challenge';
                    throw new CollectionError('challenge', status);
                }

                if (!body) {
                    lastReason = 'unavailable';
                    throw new CollectionError('unavailable', status);
                }

                // A clean response lets the shared spacer reclaim speed.
                this.onSuccess?.();
                this.release();
                released = true;
                return body;
            } catch (error) {
                if (!released) {
                    this.release();
                    released = true;
                }
                const normalized =
                    error instanceof CollectionError ? error : new CollectionError('unavailable');

                // Pressure signals ask the shared spacer for a little more room.
                if (normalized.reason === 'rate_limited' || normalized.reason === 'challenge') {
                    this.onBusy?.();
                }

                // Permanent failures are not retried.
                if (
                    normalized.reason === 'not_found' ||
                    normalized.reason === 'invalid_input'
                ) {
                    throw normalized;
                }

                lastReason = normalized.reason;
                if (attempt >= this.maxRetries) throw normalized;

                this.onRetry?.();
                // The retry goes out over a different connection, and the shared
                // spacer has already widened, so only a short pause is needed here.
                const backoffBase = 250;
                await sleep(backoffBase * attempt + Math.floor(Math.random() * 200));
            }
        }

        throw new CollectionError(lastReason);
    }
}

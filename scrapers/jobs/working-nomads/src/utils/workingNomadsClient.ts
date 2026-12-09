/**
 * Collection client for the live Working Nomads remote-jobs feed.
 *
 * One warmed session per run with light retries and a single sticky exit
 * when a proxy is configured. All thrown errors are structured; user-facing
 * text is produced exclusively by utils/safeLog.ts so hosts and parameters
 * never reach logs or output.
 */

import { ProxyAgent, fetch as undiciFetch, type Dispatcher } from 'undici';
import { buildProxyUrl, nextSessionId, type ProxyEnvConfig } from './proxy.js';
import { LogMessages } from './actorLog.js';

const SITE_BASE = 'https://www.workingnomads.com';
const FEED_PATH = '/api/exposed_jobs/';
const DEFAULT_RETRIES = 4;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRY_DELAY_MS = 1_000;

/** One row of the live remote-jobs feed. */
export interface FeedJob {
    url: string;
    title: string;
    description: string;
    company_name: string;
    category_name: string;
    tags: string;
    location: string;
    pub_date: string;
}

/**
 * Structured error for collection failures.
 * The message never contains a URL, host, or parameters.
 */
export class WorkingNomadsClientError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'WorkingNomadsClientError';
    }
}

export interface WorkingNomadsClientOptions {
    /** Owner-configured proxy (local runs). */
    proxy?: ProxyEnvConfig;
    /** Externally supplied proxy URL supplier (Apify proxy on the platform). */
    getProxyUrl?: () => Promise<string | undefined>;
    /** Keep one sticky exit for the whole run. */
    stickySession?: boolean;
    timeout?: number;
    retries?: number;
    retryDelayMs?: number;
    log?: (message: string) => void;
}

const FEED_HEADERS: Record<string, string> = {
    accept: 'application/json, text/plain, */*',
    'accept-language': 'en-US,en;q=0.9',
    referer: `${SITE_BASE}/jobs`,
    'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};

const DETAIL_HEADERS: Record<string, string> = {
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'en-US,en;q=0.9',
    referer: `${SITE_BASE}/jobs`,
    'user-agent': FEED_HEADERS['user-agent'],
};

export class WorkingNomadsClient {
    private readonly retries: number;
    private readonly retryDelayMs: number;
    private readonly timeout: number;
    private readonly proxy?: ProxyEnvConfig;
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly stickySession: boolean;
    private readonly log?: (message: string) => void;
    private sessionId: string;
    private dispatcher?: Dispatcher;
    private dispatcherKey?: string;
    private requestCount = 0;
    private warmed = false;

    constructor(options: WorkingNomadsClientOptions = {}) {
        this.retries = options.retries ?? DEFAULT_RETRIES;
        this.retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
        this.timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
        this.proxy = options.proxy;
        this.getProxyUrl = options.getProxyUrl;
        this.stickySession = options.stickySession ?? true;
        this.sessionId = nextSessionId();
        this.log = options.log;
    }

    /** Dispatcher for proxied requests (one sticky exit per run when asked). */
    private async getDispatcher(): Promise<Dispatcher | undefined> {
        let proxyUrl: string | undefined;
        if (this.getProxyUrl) {
            try {
                proxyUrl = (await this.getProxyUrl()) ?? undefined;
            } catch {
                proxyUrl = undefined;
            }
        } else if (this.proxy?.host) {
            proxyUrl = buildProxyUrl(this.proxy, {
                country: this.proxy.country,
                session: this.stickySession ? this.sessionId : nextSessionId(),
            });
        } else if (this.proxy?.urls?.length) {
            proxyUrl = this.proxy.urls[Math.floor(Math.random() * this.proxy.urls.length)];
        }
        if (!proxyUrl) return undefined;
        // Reuse one dispatcher per proxy URL so the run keeps a single exit.
        if (!this.dispatcher || this.dispatcherKey !== proxyUrl) {
            try {
                await this.dispatcher?.close();
            } catch {
                /* ignore */
            }
            this.dispatcher = new ProxyAgent(proxyUrl);
            this.dispatcherKey = proxyUrl;
        }
        return this.dispatcher;
    }

    private async get(
        url: string,
        headers: Record<string, string>,
        redirect: 'follow' | 'manual',
        timeoutMs: number,
    ): Promise<{ status: number; location: string | null; json: () => Promise<unknown>; consume: () => Promise<void> }> {
        const dispatcher = await this.getDispatcher();
        const res = await undiciFetch(url, {
            method: 'GET',
            headers,
            redirect,
            signal: AbortSignal.timeout(timeoutMs),
            ...(dispatcher ? { dispatcher } : {}),
        });
        return {
            status: res.status,
            location: res.headers.get('location'),
            json: () => res.json() as Promise<unknown>,
            consume: async () => {
                await res.arrayBuffer().catch(() => undefined);
            },
        };
    }

    /**
     * Warm-up: one cheap homepage visit on the sticky exit so the session
     * the feed expects is established. Best-effort — a cold first hop still
     * often succeeds on retry.
     */
    async warmSession(): Promise<void> {
        if (this.warmed) return;
        this.warmed = true;
        try {
            const res = await this.get(`${SITE_BASE}/jobs`, DETAIL_HEADERS, 'follow', 20_000);
            await res.consume();
            if (res.status >= 200 && res.status < 400) {
                this.log?.(LogMessages.sessionReady);
            } else {
                this.log?.(LogMessages.sessionWarm);
            }
        } catch {
            // Warm-up is best-effort.
        }
    }

    /**
     * Fetch the full live remote-jobs feed with retry. One call returns
     * every live job; filtering happens in the feature layer.
     */
    async fetchFeed(): Promise<FeedJob[]> {
        await this.warmSession();

        for (let attempt = 1; attempt <= this.retries; attempt += 1) {
            try {
                const res = await this.get(`${SITE_BASE}${FEED_PATH}`, FEED_HEADERS, 'follow', this.timeout);
                const status = res.status ?? 0;

                if (status === 429 || status === 502 || status === 503) {
                    this.log?.(LogMessages.busyRetry(status, attempt, this.retries));
                    await res.consume();
                    await this.sleep(this.retryDelayMs * attempt + Math.floor(Math.random() * 1_000));
                    continue;
                }
                if (status < 200 || status >= 400) {
                    await res.consume();
                    throw new WorkingNomadsClientError('Collection failed.', status, status >= 500);
                }

                const body = await res.json().catch(() => null);
                this.requestCount += 1;
                if (!Array.isArray(body)) {
                    throw new WorkingNomadsClientError('Collection failed.', status, true);
                }
                return body.filter(
                    (row): row is FeedJob =>
                        Boolean(row) && typeof row === 'object' && typeof (row as FeedJob).url === 'string',
                );
            } catch (error) {
                if (error instanceof WorkingNomadsClientError && !error.retryable) throw error;
                if (attempt >= this.retries) {
                    if (error instanceof WorkingNomadsClientError) throw error;
                    throw new WorkingNomadsClientError('Collection failed.', undefined, false);
                }
                this.log?.(LogMessages.connectionRetry(attempt, this.retries));
                await this.sleep(this.retryDelayMs * attempt);
            }
        }

        throw new WorkingNomadsClientError('Collection failed.', undefined, false);
    }

    /**
     * Resolve a job's direct apply destination (the job link hands off to
     * the employer's own application page). Reads the hand-off target
     * without downloading the destination page. Returns null when no
     * destination is advertised — the row is still exported either way.
     */
    async resolveApplyUrl(jobUrl: string): Promise<string | null> {
        for (let attempt = 1; attempt <= 2; attempt += 1) {
            try {
                const res = await this.get(jobUrl, DETAIL_HEADERS, 'manual', 15_000);
                await res.consume();
                this.requestCount += 1;
                const target = res.location;
                if (typeof target === 'string' && target.startsWith('http')) return target;
                if (typeof target === 'string' && target.startsWith('/')) return `${SITE_BASE}${target}`;
                return null;
            } catch {
                if (attempt >= 2) return null;
                await this.sleep(500 * attempt);
            }
        }
        return null;
    }

    get totalRequests(): number {
        return this.requestCount;
    }

    async close(): Promise<void> {
        try {
            await this.dispatcher?.close();
        } catch {
            /* ignore */
        }
        this.dispatcher = undefined;
        this.dispatcherKey = undefined;
    }

    private sleep(ms: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }
}

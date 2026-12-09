/**
 * Fast per-item collection client for the Europages directory.
 *
 * One warmed connection pool is reused for the whole run; a handful of them are
 * used together so a single slow exchange never becomes the bottleneck. Every
 * call returns a plain `{ ok, status, body, finalUrl }` result and never throws
 * for network-level problems — callers decide what to do about them.
 */
import { Agent, ProxyAgent, request } from 'undici';
import { sleep } from './concurrency.js';
import { safeErrorLog } from './safeLog.js';

const BASE_ORIGIN = 'https://www.europages.co.uk';
const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT_MS = 30_000;
/** Company websites are third-party and can be slow — they get a tighter budget. */
const EXTERNAL_REQUEST_TIMEOUT_MS = 9_000;

const USER_AGENTS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
];

export interface FetchResult {
    ok: boolean;
    status: number;
    body: string;
    finalUrl: string;
}

/** One reusable connection lane (its own dispatcher/session). */
export interface FetchLane {
    fetchHtml: (url: string) => Promise<FetchResult>;
    fetchWebsiteContacts: (url: string) => Promise<{ html: string | null }>;
}

export interface ClientOptions {
    getProxyUrl?: () => Promise<string | undefined>;
    /** Returns a proxy URL for a specific lane; falls back to getProxyUrl. */
    getProxyUrlForLane?: (laneIndex: number) => Promise<string | undefined>;
    log?: (message: string) => void;
    /** Max cached dispatchers (one per distinct proxy session). */
    poolSize?: number;
}

function isHtml(contentType: string | undefined): boolean {
    if (!contentType) return true;
    return /text\/html|application\/xhtml|text\/plain/i.test(contentType);
}

export class EuropagesClient {
    private readonly options: ClientOptions;
    private readonly dispatchers = new Map<string, Agent | ProxyAgent>();
    private readonly lanes = new Map<number, FetchLane>();
    private warm = false;
    private warmStarted = false;
    private laneCounter = 0;

    constructor(options: ClientOptions = {}) {
        this.options = options;
    }

    /** True once the background warm-up request has completed. */
    get isWarm(): boolean {
        return this.warm;
    }

    /**
     * Establish the session once. The ping runs in the background so it never
     * delays the first result — the first feature request reuses the same
     * connection pool either way.
     */
    warmUp(): Promise<void> {
        if (this.warmStarted) return Promise.resolve();
        this.warmStarted = true;
        void this.fetchHtml(`${BASE_ORIGIN}/`)
            .then(() => {
                this.warm = true;
            })
            .catch(() => {
                this.options.log?.('Connection warm-up skipped — continuing.');
            });
        return Promise.resolve();
    }

    /**
     * Hand out a dedicated lane. Each lane keeps its own connection so several
     * profile lookups can run together without competing for one session.
     */
    async acquireLane(index = this.laneCounter++): Promise<FetchLane | null> {
        const existing = this.lanes.get(index);
        if (existing) return existing;
        const lane: FetchLane = {
            fetchHtml: async (url) => this.fetchHtml(url, index),
            fetchWebsiteContacts: async (url) => ({ html: await this.fetchExternalHtml(url, index) }),
        };
        this.lanes.set(index, lane);
        return lane;
    }

    releaseLane(_lane: FetchLane): void {
        /* lanes are pooled for the run — nothing to release */
    }

    /** Fetch a directory page and return its document. */
    async fetchHtml(url: string, laneIndex?: number): Promise<FetchResult> {
        return this.fetch(url, { laneIndex, allowRedirects: true });
    }

    /** Fetch a page from a company's own website (lead enrichment only). */
    async fetchExternalHtml(url: string, laneIndex?: number): Promise<string | null> {
        try {
            const res = await this.fetch(url, {
                laneIndex,
                allowRedirects: true,
                accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
                timeoutMs: EXTERNAL_REQUEST_TIMEOUT_MS,
            });
            return res.ok ? res.body : null;
        } catch {
            return null;
        }
    }

    async dispose(): Promise<void> {
        const unique = new Set(this.dispatchers.values());
        this.dispatchers.clear();
        this.lanes.clear();
        await Promise.allSettled([...unique].map((d) => d.close()));
    }

    // ── internals ────────────────────────────────────────────────────────────

    private async dispatcherFor(laneIndex?: number): Promise<{ dispatcher?: Agent | ProxyAgent; key: string }> {
        const getUrl = this.options.getProxyUrlForLane ?? this.options.getProxyUrl;
        const proxyUrl = getUrl ? await getUrl(laneIndex ?? 0).catch(() => undefined) : undefined;
        if (!proxyUrl) return { dispatcher: undefined, key: 'direct' };

        const cached = this.dispatchers.get(proxyUrl);
        if (cached) return { dispatcher: cached, key: proxyUrl };

        const dispatcher = new ProxyAgent({
            uri: proxyUrl,
            requestTls: { rejectUnauthorized: false },
        });
        // Keep the pool small: one dispatcher per session, trimmed when it grows.
        const maxDispatchers = Math.max(2, this.options.poolSize ?? 10);
        if (this.dispatchers.size >= maxDispatchers) {
            const oldestKey = this.dispatchers.keys().next().value;
            if (oldestKey) {
                const oldest = this.dispatchers.get(oldestKey);
                this.dispatchers.delete(oldestKey);
                void oldest?.close().catch(() => undefined);
            }
        }
        this.dispatchers.set(proxyUrl, dispatcher);
        return { dispatcher, key: proxyUrl };
    }

    private userAgent(): string {
        return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
    }

    private async fetch(
        url: string,
        opts: { laneIndex?: number; allowRedirects: boolean; accept?: string; timeoutMs?: number },
    ): Promise<FetchResult> {
        let current = url;
        const chain: string[] = [];

        for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
            try {
                const { dispatcher } = await this.dispatcherFor(opts.laneIndex);
                const response = await request(current, {
                    method: 'GET',
                    dispatcher,
                    maxRedirections: 0,
                    headers: {
                        'user-agent': this.userAgent(),
                        accept: opts.accept ?? 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                        'accept-language': 'en-GB,en-US;q=0.9,en;q=0.8,de;q=0.6,fr;q=0.5',
                        'cache-control': 'no-cache',
                    },
                    signal: AbortSignal.timeout(opts.timeoutMs ?? REQUEST_TIMEOUT_MS),
                });

                const status = response.statusCode;
                const location = (response.headers.location as string | undefined) ?? undefined;

                if (opts.allowRedirects && status >= 300 && status < 400 && location) {
                    await response.body.dump();
                    const next = new URL(location, current);
                    if (!chain.includes(next.href) && chain.length < MAX_REDIRECTS) {
                        chain.push(next.href);
                        current = next.href;
                        continue;
                    }
                    return { ok: false, status, body: '', finalUrl: current };
                }

                const contentType = (response.headers['content-type'] as string | undefined) ?? undefined;
                const body = status === 200 && isHtml(contentType) ? await response.body.text() : '';
                if (status !== 200) await response.body.dump().catch(() => undefined);

                return { ok: status === 200 && Boolean(body), status, body, finalUrl: current };
            } catch (error) {
                // Retry once on a soft failure, then report an empty result.
                if (hop === 0) {
                    safeErrorLog(
                        { error: () => undefined, warning: () => undefined },
                        error,
                        'directory data',
                    );
                    await sleep(400 + Math.floor(Math.random() * 400));
                    continue;
                }
                return { ok: false, status: 0, body: '', finalUrl: current };
            }
        }

        return { ok: false, status: 0, body: '', finalUrl: current };
    }
}

export { BASE_ORIGIN as EUROPAGES_ORIGIN };

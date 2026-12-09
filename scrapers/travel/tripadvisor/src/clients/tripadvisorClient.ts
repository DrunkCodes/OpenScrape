/** Resilient page client: every attempt is time-bounded and retries are capped. */
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import {
    ATTEMPT_GRACE_MS,
    BLOCK_PAGE_MARKER,
    CONNECT_TIMEOUT_MS,
    DEFAULT_BUDGET_MS,
    DEFAULT_TIMEOUT_MS,
    MAX_RETRIES,
    RETRY_BASE_DELAY_MS,
    RETRY_MAX_DELAY_MS,
} from '../config/constants.js';

export interface FetchOptions {
    /** Attempts allowed for this page (default `MAX_RETRIES`). */
    maxAttempts?: number;
    useJar?: CookieJar;
    /** Minimum acceptable response size (bytes). Defaults to the page-size guard. */
    minBytes?: number;
    /** Time allowed for a single attempt. */
    timeoutMs?: number;
    /** Total wall-clock budget for the whole call, retries included. */
    budgetMs?: number;
}

export interface ClientOptions {
    /**
     * Returns an outbound route for one attempt. A fresh route per attempt keeps
     * a single bad route from slowing the whole run down.
     */
    getProxyUrl?: () => Promise<string | undefined> | string | undefined;
    log?: (message: string) => void;
    /** Local-development hook: per-attempt detail (never used on the platform). */
    onAttempt?: (info: AttemptInfo) => void;
}

export interface FetchResult {
    body: string;
    jar: CookieJar;
    tookMs: number;
    attempts: number;
}

/** Local-development detail about one page attempt. */
export interface AttemptInfo {
    attempt: number;
    ms: number;
    ok: boolean;
    /** Response status when a response arrived. */
    status?: number;
    /** `error` = no response, `small` = too little content, `status` = bad status. */
    reason: 'ok' | 'error' | 'small' | 'status';
    /** Short error code for local debugging — never a message or a URL. */
    code?: string;
    /** Underlying cause, local debugging only. Never logged by this client. */
    cause?: string;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Short, jittered backoff so a busy moment is not hammered. */
function backoffMs(attempt: number): number {
    const base = Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
    return base + Math.floor(Math.random() * 250);
}

export class TripadvisorClient {
    private readonly getProxyUrl?: ClientOptions['getProxyUrl'];
    private readonly log?: (message: string) => void;
    private readonly onAttempt?: ClientOptions['onAttempt'];
    private lastRetryLogAt = 0;
    /** Count of upstream page requests attempted (for the run summary). */
    upstreamRequestCount = 0;

    constructor(options: ClientOptions = {}) {
        this.getProxyUrl = options.getProxyUrl;
        this.log = options.log;
        this.onAttempt = options.onAttempt;
    }

    private async routeFor(): Promise<string | undefined> {
        if (!this.getProxyUrl) return undefined;
        try {
            return (await this.getProxyUrl()) ?? undefined;
        } catch {
            return undefined;
        }
    }

    /**
     * One attempt. got has no cancellation API, so the call is raced against a
     * hard deadline: the attempt can never occupy the run for longer than that.
     */
    private async requestOnce(url: string, proxyUrl: string | undefined, jar: CookieJar, timeoutMs: number) {
        const request = gotScraping({
            url,
            proxyUrl,
            cookieJar: jar,
            headerGeneratorOptions: {
                browsers: [{ name: 'chrome' }],
                devices: ['desktop'],
                operatingSystems: ['windows'],
            },
            responseType: 'text',
            timeout: { request: timeoutMs, connect: CONNECT_TIMEOUT_MS },
            throwHttpErrors: false,
            followRedirect: true,
            retry: { limit: 0 },
            http2: false,
        });
        // Keep a handler attached so an abandoned attempt can never surface as an
        // unhandled rejection, whatever happens to it afterwards.
        request.catch(() => {});

        let timer: NodeJS.Timeout | undefined;
        const deadline = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('attempt deadline reached')), timeoutMs + ATTEMPT_GRACE_MS);
        });

        try {
            return await Promise.race([request, deadline]);
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    private logRetry(): void {
        // One line per retry burst — enough to show progress without flooding.
        const now = Date.now();
        if (now - this.lastRetryLogAt < 1_000) return;
        this.lastRetryLogAt = now;
        this.log?.('Temporary issue — retrying…');
    }

    /** Fetch a page, retrying within this page's own time budget. */
    async fetchText(url: string, options: FetchOptions = {}): Promise<FetchResult> {
        const maxAttempts = Math.max(1, options.maxAttempts ?? MAX_RETRIES);
        const timeoutMs = Math.max(1_000, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
        const minBytes = options.minBytes ?? 0;
        const deadlineAt = Date.now() + Math.max(1_000, options.budgetMs ?? DEFAULT_BUDGET_MS);
        let jar = options.useJar ?? new CookieJar();

        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            // A page never spends more than its budget plus one bounded attempt.
            if (attempt > 1 && Date.now() >= deadlineAt) break;

            const proxyUrl = await this.routeFor();
            const started = Date.now();
            this.upstreamRequestCount += 1;
            try {
                const res = await this.requestOnce(url, proxyUrl, jar, timeoutMs);
                const body = typeof res.body === 'string' ? res.body : '';
                const unusable =
                    res.statusCode !== 200 ||
                    body.length < minBytes ||
                    (minBytes > 0 && body.includes(BLOCK_PAGE_MARKER));

                this.onAttempt?.({
                    attempt,
                    ms: Date.now() - started,
                    ok: !unusable,
                    status: res.statusCode,
                    reason: !unusable ? 'ok' : res.statusCode !== 200 ? 'status' : 'small',
                });
                if (!unusable) {
                    return { body, jar, tookMs: Date.now() - started, attempts: attempt };
                }
                jar = new CookieJar();
                this.logRetry();
            } catch (error) {
                const rawCode = (error as { code?: unknown })?.code;
                const cause = (error as { cause?: unknown })?.cause;
                this.onAttempt?.({
                    attempt,
                    ms: Date.now() - started,
                    ok: false,
                    reason: 'error',
                    code: typeof rawCode === 'string' ? rawCode : (error as Error)?.name,
                    cause: cause instanceof Error ? cause.message : undefined,
                });
                jar = new CookieJar();
                this.logRetry();
            }

            const wait = backoffMs(attempt);
            if (attempt >= maxAttempts || Date.now() + wait >= deadlineAt) break;
            await sleep(wait);
        }

        throw new Error('Page unavailable after retries');
    }

    /** Standard HTML page fetch with the page-size guard. */
    fetchHtml(url: string, options: FetchOptions = {}): Promise<FetchResult> {
        return this.fetchText(url, { ...options, minBytes: options.minBytes ?? 10_000 });
    }

    /** Best-effort market lookup used when a market is a city name. */
    async resolveGeoId(query: string): Promise<string | null> {
        const q = query.trim();
        if (!q) return null;
        if (/^\d+$/.test(q)) return q;
        try {
            const { body } = await this.fetchText(
                `https://www.tripadvisor.com/TypeAheadJson?action=API&types=geo&query=${encodeURIComponent(q)}&locale=en_US`,
                { minBytes: 0, maxAttempts: 2, timeoutMs: 10_000, budgetMs: 20_000 },
            );
            const parsed = JSON.parse(body) as { results?: Array<Record<string, unknown>> };
            const results = Array.isArray(parsed.results) ? parsed.results : [];
            for (const result of results) {
                const candidate =
                    result.geoid ?? result.geoId ?? result.documentId ?? result.id ?? result.value ?? null;
                const geoId = candidate != null ? String(candidate).replace(/[^0-9]/g, '') : '';
                if (geoId) return geoId;
            }
        } catch {
            this.log?.('Market lookup was inconclusive — use a numeric geo ID or the market link.');
        }
        return null;
    }
}

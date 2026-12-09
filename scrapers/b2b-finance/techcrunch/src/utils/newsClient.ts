import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';

/**
 * News fetcher error carrying only a fixed, user-safe message.
 * Raw library errors embed full locations and internal details — never forward
 * them; wrap at this single choke point.
 */
export class NewsClientError extends Error {
    constructor(
        message: string,
        public readonly kind: 'http' | 'timeout' | 'network' | 'empty' | 'retries',
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'NewsClientError';
    }
}

/** Fixed, user-facing sentences — no locations, hosts or parameters. */
export const SafeMessages = {
    blocked: 'The source is busy — retrying with a fresh connection…',
    http: 'The source returned an error for this item — skipped.',
    timeout: 'A request timed out — skipped this item.',
    network: 'A network problem interrupted this item — skipped.',
    empty: 'The source returned an empty response — skipped this item.',
    retries: 'This item could not be loaded after several attempts — skipped.',
    giveUp: 'The source is not responding right now. Please retry the run later.',
} as const;

export interface NewsClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log?: (message: string) => void;
    maxRetries?: number;
    minDelayMs?: number;
    jitterMs?: number;
    requestTimeoutMs?: number;
}

const USER_AGENTS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:134.0) Gecko/20100101 Firefox/134.0',
];

function browserHeaders(referer: string): Record<string, string> {
    const ua = USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
    return {
        'User-Agent': ua,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: referer,
        DNT: '1',
        Connection: 'keep-alive',
        'Upgrade-Insecure-Requests': '1',
    };
}

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

export interface PageResult {
    body: string;
    statusCode: number;
}

/**
 * Calm fetcher for public news coverage. Sticky connection per run, modest
 * pacing, retries with a fresh connection only on real blocks (429/403/5xx).
 */
export class NewsClient {
    private readonly getProxyUrl: () => Promise<string | undefined>;
    private readonly log?: (message: string) => void;
    private readonly maxRetries: number;
    private readonly minDelayMs: number;
    private readonly jitterMs: number;
    private readonly requestTimeoutMs: number;
    private readonly jar = new CookieJar();
    private lastRequestAt = 0;

    constructor(options: NewsClientOptions) {
        this.getProxyUrl = options.getProxyUrl;
        this.log = options.log;
        this.maxRetries = options.maxRetries ?? 3;
        this.minDelayMs = options.minDelayMs ?? 350;
        this.jitterMs = options.jitterMs ?? 450;
        this.requestTimeoutMs = options.requestTimeoutMs ?? 25_000;
    }

    private paceChain: Promise<void> = Promise.resolve();

    /**
     * Space request starts at least minDelay+jitter apart, even when several
     * stories are fetched in parallel — callers queue here, so concurrent
     * workers share one polite outbound rate instead of bursting.
     */
    private pace(): Promise<void> {
        const task = this.paceChain.then(async () => {
            const elapsed = Date.now() - this.lastRequestAt;
            const wait = this.minDelayMs + Math.floor(Math.random() * this.jitterMs) - elapsed;
            if (wait > 0) await sleep(wait);
            this.lastRequestAt = Date.now();
        });
        this.paceChain = task.catch(() => {});
        return task;
    }

    async get(url: string, options: { accept?: string; referer?: string; isFeed?: boolean } = {}): Promise<PageResult> {
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            await this.pace();
            const proxyUrl = await this.getProxyUrl();
            try {
                const response = await gotScraping({
                    url,
                    method: 'GET',
                    headers: {
                        ...browserHeaders(options.referer ?? 'https://www.google.com/'),
                        ...(options.accept ? { Accept: options.accept } : {}),
                    },
                    proxyUrl: proxyUrl || undefined,
                    http2: false,
                    responseType: 'text',
                    timeout: { request: this.requestTimeoutMs },
                    throwHttpErrors: false,
                    followRedirect: true,
                    retry: { limit: 0 },
                    cookieJar: this.jar,
                });
                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');

                if (status === 429 || status === 403 || status === 503 || status === 502) {
                    if (attempt < this.maxRetries) {
                        this.log?.(SafeMessages.blocked);
                        await sleep(1000 * attempt + Math.floor(Math.random() * 600));
                        continue;
                    }
                    throw new NewsClientError(SafeMessages.http, 'http', status, true);
                }
                if (status >= 400) {
                    throw new NewsClientError(SafeMessages.http, 'http', status, status >= 500);
                }
                if (body.length < 200 && !options.isFeed) {
                    if (attempt < this.maxRetries) {
                        await sleep(900 * attempt);
                        continue;
                    }
                    throw new NewsClientError(SafeMessages.empty, 'empty', 200, false);
                }
                return { body, statusCode: status };
            } catch (error) {
                if (error instanceof NewsClientError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) {
                    if (error instanceof NewsClientError) throw error;
                    // Rebuild unknown failures (timeouts, DNS, aborts…) into a
                    // fixed user-facing sentence — never forward raw messages.
                    throw new NewsClientError(SafeMessages.network, 'network');
                }
                await sleep(800 * attempt + Math.floor(Math.random() * 400));
            }
        }
        throw new NewsClientError(SafeMessages.retries, 'retries');
    }
}

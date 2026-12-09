import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import type { ProxyOptions } from './proxy.js';

/**
 * All user-facing failure text is rebuilt here as fixed sentences. Errors from
 * the underlying client are never forwarded: their messages can embed targets,
 * hosts, and parameters. Nothing beyond the fixed sentences below may appear in
 * logs, run output, or webhooks.
 */
export class NewsClientError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
        public readonly blocked = false,
    ) {
        super(message);
        this.name = 'NewsClientError';
    }
}

export interface NewsClientOptions {
    proxy?: ProxyOptions | null;
    log?: (message: string) => void;
    maxRetries?: number;
    minDelayMs?: number;
    jitterMs?: number;
    timeoutMs?: number;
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
 * Calm HTTP client for public news sites. Sticky IP per request batch,
 * modest pacing, retries with a fresh IP only on real blocks.
 * Error messages are fixed sentences — never raw library errors.
 */
export class NewsClient {
    private readonly proxy: ProxyOptions | null;
    private readonly log?: (message: string) => void;
    private readonly maxRetries: number;
    private readonly minDelayMs: number;
    private readonly jitterMs: number;
    private readonly timeoutMs: number;
    private readonly jar = new CookieJar();
    private lastRequestAt = 0;

    constructor(options: NewsClientOptions) {
        this.proxy = options.proxy ?? null;
        this.log = options.log;
        this.maxRetries = options.maxRetries ?? 3;
        this.minDelayMs = options.minDelayMs ?? 400;
        this.jitterMs = options.jitterMs ?? 500;
        this.timeoutMs = options.timeoutMs ?? 35_000;
    }

    /** Fresh identity per retry — a blocked session is never reused. */
    rotateIp(): void {
        this.jar.removeAllCookiesSync?.();
    }

    private async pace(): Promise<void> {
        const elapsed = Date.now() - this.lastRequestAt;
        const wait = this.minDelayMs + Math.floor(Math.random() * this.jitterMs) - elapsed;
        if (wait > 0) await sleep(wait);
        this.lastRequestAt = Date.now();
    }

    async get(url: string, options: { accept?: string; referer?: string; isFeed?: boolean } = {}): Promise<PageResult> {
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            await this.pace();
            let proxyUrl: string | undefined;
            try {
                proxyUrl = await this.proxy?.getProxyUrl();
            } catch {
                proxyUrl = undefined;
            }
            try {
                const response = await gotScraping({
                    url,
                    method: 'GET',
                    headers: {
                        ...browserHeaders(options.referer ?? 'https://www.google.com/'),
                        ...(options.accept ? { Accept: options.accept } : {}),
                    },
                    proxyUrl,
                    http2: false,
                    responseType: 'text',
                    timeout: { request: this.timeoutMs },
                    throwHttpErrors: false,
                    followRedirect: true,
                    retry: { limit: 0 },
                    cookieJar: this.jar,
                });
                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');

                if (status === 429 || status === 403 || status === 503 || status === 502) {
                    this.rotateIp();
                    if (attempt < this.maxRetries) {
                        this.log?.('Busy — retrying shortly…');
                        await sleep(1200 * attempt + Math.floor(Math.random() * 800));
                        continue;
                    }
                    throw new NewsClientError('The data source is temporarily busy. Try again shortly.', status, true, true);
                }
                if (status >= 400) {
                    throw new NewsClientError('A data source responded with an unexpected status.', status, status >= 500, false);
                }
                if (body.length < 200 && !options.isFeed) {
                    this.rotateIp();
                    if (attempt < this.maxRetries) {
                        await sleep(1000 * attempt);
                        continue;
                    }
                    throw new NewsClientError('A data source returned an unreadable response.', 200, false, true);
                }
                return { body, statusCode: status };
            } catch (error) {
                // Rebuild ANY failure into a fixed sentence — never forward raw errors.
                if (error instanceof NewsClientError && !error.retryable) throw error;
                this.rotateIp();
                if (attempt >= this.maxRetries) {
                    throw new NewsClientError('A network problem interrupted the run. Try again shortly.', undefined, false, false);
                }
                await sleep(1000 * attempt + Math.floor(Math.random() * 500));
            }
        }
        throw new NewsClientError('A network problem interrupted the run. Try again shortly.', undefined, false, false);
    }
}

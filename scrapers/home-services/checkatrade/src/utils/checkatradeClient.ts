/**
 * Collection client.
 *
 * Sticky-session pool: each slot keeps its own paired session state so warm
 * sessions stay together — rotating the route while reusing state causes false
 * busy responses. When the source answers with a busy/verification page, the
 * slot is retired, a fresh route is taken, and the page is retried.
 *
 * Error hygiene: failures surface only as the fixed sentences in
 * utils/safeLog.ts. Raw library errors, addresses, and route details never leave
 * this class.
 */
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { FailureMessages, safeFailureMessage } from './safeLog.js';
import { sleep } from './concurrency.js';

const BASE = 'https://www.checkatrade.com';

const HEADERS: Record<string, string> = {
    'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-GB,en;q=0.9',
    'sec-ch-ua': '"Chromium";v="126", "Google Chrome";v="126", "Not-A.Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'same-origin',
    'sec-fetch-user': '?1',
    'Upgrade-Insecure-Requests': '1',
};

export interface CheckatradeClientOptions {
    /** Returns a sticky route for a new session (called once per pool slot). */
    getProxyUrl?: () => string | Promise<string | undefined>;
    maxRetries?: number;
    poolSize?: number;
    delayBetweenRequestsMs?: number;
    log?: (message: string) => void;
}

interface PoolEntry {
    jar: CookieJar;
    proxyUrl?: string;
    fails: number;
}

export interface FetchResult {
    body: string;
    status: number;
    finalUrl: string;
}

export class CheckatradeClient {
    private readonly getProxyUrlFn?: () => string | Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly poolSize: number;
    private readonly delayMs: number;
    private readonly log?: (message: string) => void;
    private pool: PoolEntry[] = [];
    private nextPool = 0;
    totalRequests = 0;
    busyResponses = 0;

    constructor(options: CheckatradeClientOptions = {}) {
        this.getProxyUrlFn = options.getProxyUrl;
        this.maxRetries = options.maxRetries ?? 6;
        this.poolSize = Math.max(1, options.poolSize ?? 4);
        this.delayMs = Math.max(0, options.delayBetweenRequestsMs ?? 1200);
        this.log = options.log;
    }

    /** A live route for auxiliary lookups (reuses pool sessions). */
    async getProxyUrl(): Promise<string | undefined> {
        await this.ensurePool();
        const entry = this.pool[this.nextPool % this.pool.length];
        return entry?.proxyUrl;
    }

    private async ensurePool(): Promise<void> {
        while (this.pool.length < this.poolSize) {
            const proxyUrl = await this.getProxyUrlFn?.();
            this.pool.push({ jar: new CookieJar(), proxyUrl, fails: 0 });
        }
    }

    private async pickEntry(): Promise<PoolEntry> {
        await this.ensurePool();
        const sorted = [...this.pool].sort((a, b) => a.fails - b.fails);
        const entry = sorted[this.nextPool % sorted.length] || this.pool[0];
        this.nextPool += 1;
        return entry;
    }

    private async resetEntry(entry: PoolEntry): Promise<void> {
        entry.jar = new CookieJar();
        entry.proxyUrl = await this.getProxyUrlFn?.();
        entry.fails = 0;
    }

    /** Verification pages are small and carry a distinctive title. */
    private looksLikeBusy(body: string, status: number): boolean {
        if (status === 403 || status === 429) return true;
        if (!body) return true;
        const title = body.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? '';
        if (/just a moment|attention required|you have been blocked|checking your browser/i.test(title)) return true;
        if (body.length < 3_000) return true;
        return false;
    }


    /** Collect a page, retrying on a fresh route when the source is busy. */
    async fetchHtml(url: string): Promise<FetchResult> {
        let lastErr: Error | undefined;
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const entry = await this.pickEntry();
            if (this.delayMs > 0) {
                await sleep(this.delayMs + Math.floor(Math.random() * 700));
            }
            try {
                this.totalRequests += 1;
                const response = await gotScraping({
                    url,
                    proxyUrl: entry.proxyUrl,
                    headers: {
                        ...HEADERS,
                        Referer: `${BASE}/`,
                    },
                    timeout: { request: 55_000 },
                    retry: { limit: 0 },
                    throwHttpErrors: false,
                    cookieJar: entry.jar,
                    useHeaderGenerator: true,
                    followRedirect: true,
                });
                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');
                const finalUrl = String(response.url || url);

                if (status === 404) {
                    return { body, status, finalUrl };
                }

                if (status === 429 || status === 502 || status === 503 || status === 504) {
                    entry.fails += 1;
                    this.busyResponses += 1;
                    this.log?.(FailureMessages.busy);
                    await this.resetEntry(entry);
                    await sleep(300 + Math.floor(Math.random() * 400));
                    lastErr = new Error(FailureMessages.busyFinal);
                    continue;
                }

                if (this.looksLikeBusy(body, status)) {
                    entry.fails += 1;
                    this.busyResponses += 1;
                    this.log?.(FailureMessages.busy);
                    await this.resetEntry(entry);
                    await sleep(250 + Math.floor(Math.random() * 350));
                    lastErr = new Error(FailureMessages.busyFinal);
                    continue;
                }

                if (status >= 400) {
                    lastErr = new Error(FailureMessages.busyFinal);
                    if (status >= 500) {
                        await sleep(1000 * attempt);
                        continue;
                    }
                    throw lastErr;
                }

                entry.fails = Math.max(0, entry.fails - 1);
                return { body, status, finalUrl };
            } catch (err) {
                // Never propagate raw library errors.
                lastErr = new Error(safeFailureMessage(err));
                await sleep(Math.min(600 * attempt, 2_500));
            }
        }
        throw lastErr || new Error(FailureMessages.busyFinal);
    }

    /**
     * Best-effort page read for an external business site during lead-detail
     * enrichment. Returns null on any failure (callers treat it as "no details").
     */
    async fetchExternalHtml(url: string): Promise<string | null> {
        try {
            const proxyUrl = await this.getProxyUrl();
            const response = await gotScraping({
                url,
                proxyUrl,
                headers: {
                    'User-Agent': HEADERS['User-Agent'],
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'en-GB,en;q=0.9',
                },
                timeout: { request: 15_000 },
                retry: { limit: 0 },
                throwHttpErrors: false,
                followRedirect: true,
            });
            if ((response.statusCode ?? 0) >= 400) return null;
            const body = String(response.body ?? '');
            return body.length > 500_000 ? body.slice(0, 500_000) : body;
        } catch {
            return null;
        }
    }

}

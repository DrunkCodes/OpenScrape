/**
 * HTTP client for the directory source, ported from the proven LeadzKit
 * HomeAdvisor/Angi scraper. Sticky-session pool: each slot keeps its own
 * cookie jar + proxy exit so warm sessions stay paired (rotating the exit
 * while reusing cookies causes false blocks).
 *
 * Error hygiene: failures are described with fixed user-facing sentences.
 * Raw error objects, URLs, and proxy details never leave this class — see
 * utils/failureMessages.ts.
 */
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { FailureMessages, safeFailureMessage } from './failureMessages.js';
import { sleep } from './concurrency.js';

const ANGI_BASE = 'https://www.angi.com';
const HA_BASE = 'https://www.homeadvisor.com';

const HEADERS: Record<string, string> = {
    'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'none',
    'sec-fetch-user': '?1',
    'Upgrade-Insecure-Requests': '1',
};

export interface HaClientOptions {
    /** Returns a sticky proxy URL for a new session (called once per pool slot). May be async. */
    getProxyUrl?: () => string | Promise<string | undefined>;
    maxRetries?: number;
    poolSize?: number;
    delayBetweenRequestsMs?: number;
    log?: (message: string) => void;
}

interface PoolEntry {
    jar: CookieJar;
    proxyUrl?: string;
    warmed: boolean;
    fails: number;
}

export class HaClient {
    private readonly getProxyUrlFn?: () => string | Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly poolSize: number;
    private readonly delayMs: number;
    private readonly log?: (message: string) => void;
    private pool: PoolEntry[] = [];
    private nextPool = 0;
    totalRequests = 0;

    constructor(options: HaClientOptions = {}) {
        this.getProxyUrlFn = options.getProxyUrl;
        this.maxRetries = options.maxRetries ?? 5;
        this.poolSize = Math.max(1, options.poolSize ?? 4);
        this.delayMs = Math.max(0, options.delayBetweenRequestsMs ?? 1800);
        this.log = options.log;
    }

    /** Sticky proxy for external lead-detail lookups (reuse pool sessions). */
    async getProxyUrl(): Promise<string | undefined> {
        await this.ensurePool();
        const entry = this.pool[this.nextPool % this.pool.length];
        return entry?.proxyUrl;
    }

    private async ensurePool(): Promise<void> {
        while (this.pool.length < this.poolSize) {
            const proxyUrl = await this.getProxyUrlFn?.();
            this.pool.push({
                jar: new CookieJar(),
                proxyUrl,
                warmed: false,
                fails: 0,
            });
        }
    }

    private async pickEntry(): Promise<PoolEntry> {
        await this.ensurePool();
        // Prefer entries with fewer fails
        const sorted = [...this.pool].sort((a, b) => a.fails - b.fails);
        const entry = sorted[this.nextPool % sorted.length] || this.pool[0];
        this.nextPool += 1;
        return entry;
    }

    private async resetEntry(entry: PoolEntry): Promise<void> {
        entry.jar = new CookieJar();
        entry.warmed = false;
        entry.proxyUrl = await this.getProxyUrlFn?.();
        entry.fails = 0;
    }

    private looksLikeBlock(body: string, status: number): boolean {
        if (status === 403 || status === 429) return true;
        if (!body) return true;
        // Challenge pages are usually small + marker; large HTML with scripts can still be valid
        const captcha =
            /Just a moment|captcha-delivery|cf-chl-bypass|challenge-platform|datadome|Attention Required/i.test(
                body,
            );
        if (captcha && body.length < 25_000) return true;
        if (body.length < 800) return true;
        return false;
    }

    private async warm(entry: PoolEntry): Promise<void> {
        if (entry.warmed) return;
        try {
            await gotScraping({
                url: ANGI_BASE + '/',
                proxyUrl: entry.proxyUrl,
                headers: HEADERS,
                timeout: { request: 35_000 },
                retry: { limit: 0 },
                throwHttpErrors: false,
                cookieJar: entry.jar,
                useHeaderGenerator: true,
            });
            await sleep(600 + Math.floor(Math.random() * 400));
            await gotScraping({
                url: HA_BASE + '/',
                proxyUrl: entry.proxyUrl,
                headers: HEADERS,
                timeout: { request: 30_000 },
                retry: { limit: 0 },
                throwHttpErrors: false,
                cookieJar: entry.jar,
                useHeaderGenerator: true,
            });
            entry.warmed = true;
        } catch {
            entry.warmed = false;
        }
    }

    async fetchHtml(url: string): Promise<{ body: string; status: number; finalUrl: string }> {
        let lastErr: Error | undefined;
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const entry = await this.pickEntry();
            await this.warm(entry);
            if (this.delayMs > 0) {
                await sleep(this.delayMs + Math.floor(Math.random() * 800));
            }
            try {
                this.totalRequests += 1;
                const response = await gotScraping({
                    url,
                    proxyUrl: entry.proxyUrl,
                    headers: {
                        ...HEADERS,
                        Referer: url.includes('homeadvisor') ? HA_BASE + '/' : ANGI_BASE + '/',
                        'sec-fetch-site': 'same-origin',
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

                if (status === 429 || status === 503 || status === 502 || status === 504) {
                    this.log?.(`Source busy — retrying…`);
                    entry.fails += 1;
                    await sleep(2000 * attempt);
                    continue;
                }

                if (this.looksLikeBlock(body, status)) {
                    entry.fails += 1;
                    this.log?.(
                        `Rate limited (attempt ${attempt}) — switching connection…`,
                    );
                    await this.resetEntry(entry);
                    await sleep(2500 * attempt);
                    lastErr = new Error(FailureMessages.blockedFinal);
                    continue;
                }

                if (status === 404) {
                    return { body, status, finalUrl };
                }

                if (status >= 400) {
                    lastErr = new Error(FailureMessages.blockedFinal);
                    if (status >= 500) {
                        await sleep(1000 * attempt);
                        continue;
                    }
                    throw lastErr;
                }

                entry.fails = Math.max(0, entry.fails - 1);
                return { body, status, finalUrl };
            } catch (err) {
                // Never propagate raw library errors (they embed URLs).
                lastErr = new Error(safeFailureMessage(err));
                await sleep(1200 * attempt);
            }
        }
        throw lastErr || new Error(FailureMessages.blockedFinal);
    }

    /**
     * Best-effort fetch of an external business website for lead details.
     * Returns null on any failure (callers treat it as "no details").
     */
    async fetchWebsiteHtml(url: string): Promise<string | null> {
        try {
            const proxyUrl = await this.getProxyUrl();
            const response = await gotScraping({
                url,
                proxyUrl,
                headers: {
                    'User-Agent': HEADERS['User-Agent'],
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'en-US,en;q=0.9',
                },
                timeout: { request: 12_000 },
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

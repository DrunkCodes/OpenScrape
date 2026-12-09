/**
 * Retrieval client — ported from the proven Houzz collection module.
 *
 * Keeps a small pool of warmed connections so parallel work reuses healthy
 * sessions instead of opening a cold one per item, rotates the connection when
 * a request is challenged, and applies bounded backoff before giving up.
 *
 * Secrets rule: the raw error object is never logged and never forwarded. Every
 * failure leaves this class as a fixed, user-safe sentence.
 */
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { safeFailureMessage } from './errorHygiene.js';
import type { RunLogger } from '../types.js';

export const SITE_ORIGIN = 'https://www.houzz.com';

export type GetProxyUrl = () => Promise<string | undefined>;

const HEADERS: Record<string, string> = {
    'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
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

interface PoolEntry {
    jar: CookieJar;
    warm?: Promise<void>;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface HouzzClientOptions {
    getProxyUrl?: GetProxyUrl;
    maxRetries?: number;
    poolSize?: number;
    timeoutMs?: number;
    siteTimeoutMs?: number;
    log?: RunLogger;
}

export class HouzzClient {
    private readonly getProxyUrl?: GetProxyUrl;
    private readonly maxRetries: number;
    private readonly poolSize: number;
    private readonly timeoutMs: number;
    private readonly siteTimeoutMs: number;
    private readonly log?: RunLogger;
    private readonly pool: PoolEntry[] = [];
    private nextPool = 0;

    constructor(options: HouzzClientOptions = {}) {
        this.getProxyUrl = options.getProxyUrl;
        this.maxRetries = options.maxRetries ?? 5;
        this.poolSize = Math.max(1, options.poolSize ?? 6);
        this.timeoutMs = options.timeoutMs ?? 30_000;
        this.siteTimeoutMs = options.siteTimeoutMs ?? 15_000;
        this.log = options.log;
    }

    /** Rotating pool entry — spreads parallel work across healthy sessions. */
    private pickEntry(): PoolEntry {
        while (this.pool.length < this.poolSize) this.pool.push({ jar: new CookieJar() });
        const entry = this.pool[this.nextPool % this.pool.length];
        this.nextPool += 1;
        return entry;
    }

    /** Warm a session once; concurrent callers share the same warm-up. */
    private async warmEntry(entry: PoolEntry): Promise<void> {
        if (!entry.warm) {
            entry.warm = (async () => {
                const proxyUrl = await this.resolveProxyUrl();
                try {
                    await gotScraping({
                        url: SITE_ORIGIN,
                        ...(proxyUrl ? { proxyUrl } : {}),
                        headers: HEADERS,
                        timeout: { request: this.timeoutMs },
                        retry: { limit: 0 },
                        throwHttpErrors: false,
                        cookieJar: entry.jar,
                        useHeaderGenerator: false,
                    });
                } catch {
                    /* warm-up is best effort */
                }
            })();
        }
        await entry.warm;
    }

    /** A challenged session is never reused — the next call warms a fresh one. */
    private recycle(entry: PoolEntry): void {
        entry.warm = undefined;
        entry.jar.removeAllCookiesSync();
    }

    private async resolveProxyUrl(): Promise<string | undefined> {
        if (!this.getProxyUrl) return undefined;
        try {
            return await this.getProxyUrl();
        } catch {
            return undefined;
        }
    }

    private looksUnusable(body: string): boolean {
        if (!body) return true;
        if (body.includes('robot check') || body.includes('Checking your browser')) return true;
        if (body.includes('Just a moment') || body.includes('challenge-platform')) return true;
        // Very short pages with no structured payload are challenge/error shells.
        return body.length < 500 && !body.includes('hz-ctx');
    }

    private buildUrl(target: string, params?: Record<string, string>): string {
        const base = target.startsWith('http')
            ? target
            : `${SITE_ORIGIN}${target.startsWith('/') ? target : `/${target}`}`;
        const url = new URL(base);
        for (const [key, value] of Object.entries(params ?? {})) {
            if (value === undefined || value === null || value === '') continue;
            url.searchParams.set(key, String(value));
        }
        return url.toString();
    }

    /**
     * Retrieve one listing or profile page.
     * @param target Absolute URL or site-relative path.
     */
    async fetchPage(target: string, params?: Record<string, string>): Promise<string> {
        const url = this.buildUrl(target, params);
        let lastSafeMessage = 'A network problem interrupted this run. Retries usually help.';

        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const entry = this.pickEntry();
            await this.warmEntry(entry);
            const proxyUrl = await this.resolveProxyUrl();

            try {
                const response = await gotScraping({
                    url,
                    ...(proxyUrl ? { proxyUrl } : {}),
                    headers: HEADERS,
                    timeout: { request: this.timeoutMs },
                    retry: { limit: 0 },
                    throwHttpErrors: false,
                    cookieJar: entry.jar,
                    useHeaderGenerator: false,
                });

                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');

                if (status === 429 || status === 503 || status === 502 || status === 504) {
                    lastSafeMessage =
                        'A data source is rate-limiting this run. Lower the workload or try again shortly.';
                    this.log?.warning('Source busy — retrying shortly…');
                    this.recycle(entry);
                    await sleep(400 * attempt + Math.floor(Math.random() * 300));
                    continue;
                }

                if (status === 403 || status === 401) {
                    lastSafeMessage = 'A data source refused this attempt. Retries usually help.';
                    this.log?.warning('Access check encountered — rotating connection and retrying…');
                    this.recycle(entry);
                    await sleep(300 * attempt + Math.floor(Math.random() * 300));
                    continue;
                }

                // A small number of valid listings answer with a soft error but
                // still carry a complete payload — accept those.
                if (status === 404 && body.length > 5_000) return body;

                if (this.looksUnusable(body)) {
                    lastSafeMessage = 'A data source returned an unusable response. Retrying usually helps.';
                    this.log?.warning('Unusable response — rotating connection and retrying…');
                    this.recycle(entry);
                    await sleep(300 * attempt + Math.floor(Math.random() * 300));
                    continue;
                }

                return body;
            } catch (error) {
                lastSafeMessage = safeFailureMessage(error);
                if (attempt >= this.maxRetries) break;
                this.recycle(entry);
                await sleep(300 * attempt + Math.floor(Math.random() * 300));
            }
        }

        throw new Error(lastSafeMessage);
    }

    /**
     * Retrieve a professional's own public website (lead details only).
     * Bounded and non-retrying: an unreachable site just means no extra details.
     */
    async fetchExternalPage(target: string): Promise<string | null> {
        const value = target.trim();
        if (!value) return null;
        const url = value.startsWith('http') ? value : `https://${value}`;

        try {
            const proxyUrl = await this.resolveProxyUrl();
            const response = await gotScraping({
                url,
                ...(proxyUrl ? { proxyUrl } : {}),
                headers: {
                    'User-Agent': HEADERS['User-Agent'],
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'en-US,en;q=0.9',
                },
                timeout: { request: this.siteTimeoutMs },
                retry: { limit: 0 },
                throwHttpErrors: false,
                useHeaderGenerator: false,
            });

            if ((response.statusCode ?? 0) >= 400) return null;
            const body = String(response.body ?? '');
            return body.length > 500_000 ? body.slice(0, 500_000) : body;
        } catch {
            return null;
        }
    }
}

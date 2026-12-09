/**
 * Healthgrades client — ported from the proven LeadzKit scraper.
 * Rotating sessions, rate-limit/access-check handling, bounded retries.
 *
 * House rule: every failure is rebuilt into a fixed user-facing sentence at
 * `safeFailureMessage` before it can reach a log, the dataset, or a webhook.
 * The raw error object is never logged, not even at debug level.
 */
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { safeFailureMessage } from './errorHygiene.js';

export class HealthgradesClientError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'HealthgradesClientError';
    }
}

const BASE_URL = 'https://www.healthgrades.com';

export function buildSearchUrl(query: string, location?: string, page = 1): string {
    const params = new URLSearchParams();
    params.set('what', query);
    if (location) params.set('where', location);
    if (page > 1) params.set('pageNum', String(page));
    return `${BASE_URL}/usearch?${params.toString()}`;
}

export function profileUrlFromSlug(nameSlug: string): string {
    return `${BASE_URL}/physician/${nameSlug}`;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// Keep connection settings conservative for reliable collection
const HEADERS: Record<string, string> = {
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
};

export interface HealthgradesClientOptions {
    getProxyUrl?: () => Promise<string | undefined>;
    maxRetries?: number;
    log?: { info: (msg: string) => void; warning: (msg: string) => void; error: (msg: string) => void };
}

export class HealthgradesClient {
    private readonly getProxyUrl: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly cookieJar: CookieJar;
    private readonly log?: { info: (msg: string) => void; warning: (msg: string) => void; error: (msg: string) => void };
    private requestCount = 0;

    constructor(options: HealthgradesClientOptions = {}) {
        this.getProxyUrl = options.getProxyUrl ?? (async () => undefined);
        this.maxRetries = options.maxRetries ?? 5;
        this.cookieJar = new CookieJar();
        this.log = options.log;
    }

    /** Clear cookie jar to avoid stale cookies causing connection issues */
    private clearCookies(): void {
        this.cookieJar.removeAllCookiesSync();
    }

    private isWafChallenge(html: string): boolean {
        if (html.length > 100_000) return false;
        return (
            html.includes('Human Verification') ||
            (html.includes('captcha-container') && html.includes('AwsWafIntegration') && html.length < 10_000)
        );
    }

    private isGeoBlocked(html: string): boolean {
        return html.includes('not available in your area') || html.includes('restricted area');
    }

    /**
     * Fetch one page from the data source. Failures are classified and rebuilt
     * into fixed user-facing sentences; raw details never surface.
     */
    async fetchPage(url: string): Promise<string> {
        let lastSafe = 'A network problem interrupted this run. Retries usually help.';
        for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
            const proxyUrl = await this.getProxyUrl();
            try {
                const response = await gotScraping({
                    url,
                    proxyUrl,
                    headers: HEADERS,
                    cookieJar: this.cookieJar,
                    retry: { limit: 0 },
                    throwHttpErrors: false,
                    http2: false,
                    timeout: { request: 30_000 },
                });
                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');

                if (status === 429 || status === 503) {
                    lastSafe = 'The data source is rate-limiting this run. Lower concurrency or try again shortly.';
                    this.log?.warning('Data source busy — retrying…');
                    this.clearCookies();
                    await sleep(1500 * attempt);
                    continue;
                }
                if (status === 405 || (status === 200 && this.isWafChallenge(body))) {
                    lastSafe = 'A data source access check interrupted this run. Retrying usually helps.';
                    this.log?.warning('Access check encountered — rotating connection and retrying…');
                    this.clearCookies();
                    await sleep(2000 * attempt);
                    continue;
                }
                if (status === 403 && this.isGeoBlocked(body)) {
                    throw new HealthgradesClientError(
                        'The data source restricted this region — a US connection is required.',
                        403,
                        false,
                    );
                }
                if (status >= 400) {
                    throw new HealthgradesClientError(`The data source returned status ${status}.`, status, status >= 500);
                }

                this.requestCount++;
                return body;
            } catch (error) {
                if (error instanceof HealthgradesClientError && !error.retryable) throw error;
                lastSafe = safeFailureMessage(error);
                if (attempt >= this.maxRetries) break;
                this.clearCookies();
                const backoff = 1000 * attempt;
                await sleep(backoff);
            }
        }
        throw new Error(lastSafe);
    }

    get totalRequests(): number {
        return this.requestCount;
    }
}

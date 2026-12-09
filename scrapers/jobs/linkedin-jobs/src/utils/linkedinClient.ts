import { gotScraping } from 'got-scraping';
import { LogMessages } from './actorLog.js';
import { LinkedInSession } from '../auth/linkedinSession.js';

const VOYAGER_BASE = 'https://www.linkedin.com/voyager/api';

export class LinkedInApiError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'LinkedInApiError';
    }
}

export interface LinkedInClientOptions {
    session?: LinkedInSession;
    getProxyUrl?: () => Promise<string | undefined>;
    maxRetries?: number;
    log?: (message: string) => void;
}

export interface GuestRequestOptions {
    searchParams?: Record<string, string | number | boolean | undefined | null>;
    headers?: Record<string, string>;
    accept?: string;
}

export interface VoyagerRequestOptions {
    searchParams?: Record<string, string | number | boolean | undefined | null>;
    headers?: Record<string, string>;
}

function buildSearchParams(
    params?: Record<string, string | number | boolean | undefined | null>,
): Record<string, string> | undefined {
    if (!params) return undefined;
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null || value === '') continue;
        out[key] = String(value);
    }
    return out;
}

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

export class LinkedInClient {
    private readonly session: LinkedInSession;
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly log?: (message: string) => void;

    constructor(options: LinkedInClientOptions) {
        this.session = options.session ?? new LinkedInSession({});
        this.getProxyUrl = options.getProxyUrl;
        this.maxRetries = options.maxRetries ?? 3;
        this.log = options.log;
    }

    get isAuthenticated(): boolean {
        return this.session.isAuthenticated;
    }

    /**
     * Unauthenticated request to a public / guest LinkedIn endpoint.
     * Returns raw text (HTML or fragment). Handles 429/999 throttling with
     * proxy rotation + backoff.
     */
    async guestRequest(url: string, options: GuestRequestOptions = {}): Promise<string> {
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const proxyUrl = await this.getProxyUrl?.();
            try {
                const response = await gotScraping({
                    url,
                    method: 'GET',
                    searchParams: buildSearchParams(options.searchParams),
                    headers: {
                        Accept: options.accept ?? 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                        'Accept-Language': 'en-US,en;q=0.9',
                        ...options.headers,
                    },
                    proxyUrl,
                    responseType: 'text',
                    timeout: { request: 45_000 },
                    throwHttpErrors: false,
                    followRedirect: true,
                    retry: { limit: 0 },
                });

                const status = response.statusCode;
                if (status === 429 || status === 999 || status === 503) {
                    const delay = 800 * attempt + Math.floor(Math.random() * 400);
                    this.log?.(LogMessages.requestRetry);
                    await sleep(delay);
                    continue;
                }
                if (status === 404) {
                    throw new LinkedInApiError('Not found (HTTP 404)', url, 404, false);
                }
                if (status >= 400) {
                    throw new LinkedInApiError(`Guest request failed (HTTP ${status})`, url, status, status >= 500);
                }
                return response.body as string;
            } catch (error) {
                if (error instanceof LinkedInApiError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) throw error;
                await sleep(800 * attempt);
            }
        }
        throw new LinkedInApiError('Guest request failed after retries', url);
    }

    /**
     * Authenticated request to LinkedIn's internal Voyager API. Returns parsed JSON.
     */
    async voyagerRequest<T = unknown>(path: string, options: VoyagerRequestOptions = {}): Promise<T> {
        const normalizedPath = path.startsWith('/') ? path : `/${path}`;
        const url = `${VOYAGER_BASE}${normalizedPath}`;
        let authRefreshed = false;

        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const auth = await this.session.getAuth();
            const proxyUrl = await this.getProxyUrl?.();
            try {
                const response = await gotScraping({
                    url,
                    method: 'GET',
                    searchParams: buildSearchParams(options.searchParams),
                    headers: {
                        Accept: 'application/vnd.linkedin.normalized+json+2.1',
                        Cookie: auth.cookieHeader,
                        'csrf-token': auth.csrfToken,
                        'x-restli-protocol-version': '2.0.0',
                        'x-li-lang': 'en_US',
                        'x-li-track':
                            '{"clientVersion":"1.13.0","mpVersion":"1.13.0","osName":"web","timezoneOffset":0,"deviceFormFactor":"DESKTOP","mpName":"voyager-web"}',
                        Referer: 'https://www.linkedin.com/',
                        ...options.headers,
                    },
                    proxyUrl,
                    responseType: 'json',
                    timeout: { request: 45_000 },
                    throwHttpErrors: false,
                    followRedirect: false,
                    retry: { limit: 0 },
                });

                const status = response.statusCode;
                if ((status === 401 || status === 403) && !authRefreshed) {
                    authRefreshed = true;
                    this.log?.(LogMessages.sessionRefresh);
                    await this.session.invalidate();
                    continue;
                }
                if (status === 429 || status === 999 || status === 503) {
                    const delay = 1000 * attempt + Math.floor(Math.random() * 500);
                    this.log?.(LogMessages.requestRetry);
                    await sleep(delay);
                    continue;
                }
                if (status === 404) {
                    throw new LinkedInApiError('Not found (HTTP 404)', url, 404, false);
                }
                if (status >= 400) {
                    throw new LinkedInApiError(`Voyager request failed (HTTP ${status})`, url, status, status >= 500);
                }
                return response.body as T;
            } catch (error) {
                if (error instanceof LinkedInApiError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) throw error;
                await sleep(1000 * attempt);
            }
        }
        throw new LinkedInApiError('Voyager request failed after retries', url);
    }

    /** Fetch a public LinkedIn HTML page (profile/company) without auth. */
    async fetchPublicHtml(url: string): Promise<string> {
        return this.guestRequest(url, { accept: 'text/html' });
    }
}

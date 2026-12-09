/**
 * Lightweight collection client (single warmed session, shared connection).
 *
 * One shared connection pool is warmed once against the directory home page;
 * every list and detail read then reuses it. On a soft block the session
 * rotates and warms once more. Failures surface only as the fixed sentences
 * in utils/safeLog.ts.
 */
import { ProxyAgent, request } from 'undici';
import { FailureMessages, safeFailureMessage } from './safeLog.js';
import { sleep } from './concurrency.js';

const BASE = 'https://www.thomsonlocal.com';

const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const HEADERS: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-GB,en;q=0.9',
    'sec-ch-ua': '"Chromium";v="126", "Google Chrome";v="126", "Not-A.Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'Upgrade-Insecure-Requests': '1',
};

const MAX_FETCH_ATTEMPTS = 5;
const REQUEST_TIMEOUT_MS = 30_000;

export interface ThomsonLocalClientOptions {
    /** Returns a fresh route for a new session epoch. */
    getProxyUrl?: () => string | Promise<string | undefined>;
    delayBetweenRequestsMs?: number;
    log?: (message: string) => void;
}

export interface FetchResult {
    body: string;
    status: number;
    finalUrl: string;
}

export class ThomsonLocalClient {
    private readonly getProxyUrlFn?: () => string | Promise<string | undefined>;
    private readonly delayMs: number;
    private readonly log?: (message: string) => void;

    private cookieHeader = '';
    private warmedUp = false;
    private dispatcher: ProxyAgent | undefined;
    private dispatcherKey: string | undefined;

    totalRequests = 0;
    busyResponses = 0;

    constructor(options: ThomsonLocalClientOptions = {}) {
        this.getProxyUrlFn = options.getProxyUrl;
        this.delayMs = Math.max(0, options.delayBetweenRequestsMs ?? 800);
        this.log = options.log;
    }

    private async currentRoute(): Promise<string | undefined> {
        try {
            return (await this.getProxyUrlFn?.()) ?? undefined;
        } catch {
            return undefined;
        }
    }

    private dispatcherFor(route: string | undefined): ProxyAgent | undefined {
        if (!route) return undefined;
        if (this.dispatcher && this.dispatcherKey === route) return this.dispatcher;
        try {
            this.dispatcher?.close().catch(() => undefined);
        } catch { /* ignore */ }
        this.dispatcher = new ProxyAgent(route);
        this.dispatcherKey = route;
        return this.dispatcher;
    }

    private storeCookies(setCookie: string | string[] | undefined): void {
        if (!setCookie) return;
        const list = Array.isArray(setCookie) ? setCookie : [setCookie];
        const jar = new Map<string, string>();
        for (const pair of this.cookieHeader.split(';')) {
            const [k, ...rest] = pair.trim().split('=');
            if (k) jar.set(k, rest.join('='));
        }
        for (const header of list) {
            const [pair] = header.split(';');
            const eq = pair.indexOf('=');
            if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
        }
        this.cookieHeader = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    }

    /** Establish the session once with a light home-page read. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log?.('Establishing a fresh session…');
        try {
            const route = await this.currentRoute();
            const result = await this.fetchOnce(`${BASE}/`, route, BASE);
            if (result.status === 200 && result.body.length > 5_000) {
                this.log?.('Session ready.');
            }
        } catch {
            /* soft-fail: collection still proceeds */
        }
        this.warmedUp = true;
    }

    private async fetchOnce(url: string, route: string | undefined, referer: string): Promise<FetchResult> {
        const headers: Record<string, string> = { ...HEADERS, Referer: referer };
        if (this.cookieHeader) headers.Cookie = this.cookieHeader;
        const response = await request(url, {
            dispatcher: this.dispatcherFor(route),
            headers,
            headersTimeout: REQUEST_TIMEOUT_MS,
            bodyTimeout: REQUEST_TIMEOUT_MS,
            maxRedirections: 5,
        });
        const setCookie = response.headers['set-cookie'];
        this.storeCookies(Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : undefined);
        let body = '';
        for await (const chunk of response.body) {
            body += chunk;
            if (body.length > 600_000) break;
        }
        return { body, status: response.statusCode, finalUrl: url };
    }

    /** A small/block page never counts as real content. */
    private looksLikeBusy(body: string, status: number): boolean {
        if (status === 403 || status === 429 || status === 503) return true;
        if (!body || body.length < 2_000) return true;
        const title = body.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? '';
        if (/just a moment|attention required|you have been blocked|checking your browser|verify you are human|blocked by/i.test(title)) {
            return true;
        }
        return false;
    }

    /** Collect a page, rotating the session on a soft block. */
    async fetchHtml(url: string): Promise<FetchResult> {
        let last: FetchResult = { body: '', status: 0, finalUrl: url };
        for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt += 1) {
            if (!this.warmedUp) await this.warmUp();
            if (this.delayMs > 0) await sleep(this.delayMs + Math.floor(Math.random() * 400));
            this.totalRequests += 1;
            try {
                const route = await this.currentRoute();
                const result = await this.fetchOnce(url, route, `${BASE}/`);
                last = result;
                if (result.status === 404) return result;
                if (result.status >= 200 && result.status < 400 && !this.looksLikeBusy(result.body, result.status)) {
                    return result;
                }
            } catch {
                last = { body: '', status: 0, finalUrl: url };
            }

            this.busyResponses += 1;
            this.log?.(FailureMessages.busy);
            if (attempt >= 3) {
                // Fresh session epoch, then re-warm once.
                this.cookieHeader = '';
                this.warmedUp = false;
                this.dispatcherKey = undefined;
            } else {
                await sleep(700 * attempt + Math.floor(Math.random() * 500));
            }
        }
        throw new Error(safeFailureMessage(new Error(last.status ? FailureMessages.busyFinal : FailureMessages.network)));
    }

    /** Best-effort read of an external business site (lead enrichment). */
    async fetchExternalHtml(url: string): Promise<string | null> {
        try {
            const route = await this.currentRoute();
            const response = await request(url, {
                dispatcher: this.dispatcherFor(route),
                headers: {
                    'User-Agent': USER_AGENT,
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'en-GB,en;q=0.9',
                },
                headersTimeout: 15_000,
                bodyTimeout: 15_000,
                maxRedirections: 5,
            });
            if (response.statusCode >= 400) return null;
            let body = '';
            for await (const chunk of response.body) {
                body += chunk;
                if (body.length > 500_000) break;
            }
            return body;
        } catch {
            return null;
        }
    }

    /** Release pooled connections (called at the end of a run). */
    async dispose(): Promise<void> {
        try {
            await this.dispatcher?.close();
        } catch { /* ignore */ }
        this.dispatcher = undefined;
    }
}

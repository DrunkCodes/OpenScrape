/**
 * G2 collection core — lightweight catalog extraction with session reuse,
 * cookie handling, and layered fallbacks. Never logs raw errors: callers
 * present sanitized, user-facing messages only.
 */

import { ProxyAgent, fetch as undiciFetch, type Dispatcher } from 'undici';

const BASE = 'https://www.g2.com';

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0',
];

/** How many fresh attempts one URL gets before we give up on it. */
const FETCH_ATTEMPTS = 3;

export interface FetchResult {
    ok: boolean;
    status: number;
    body: string;
    /** True when the source actively refused this request (not our fault). */
    blocked: boolean;
}

export interface G2ClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
    maxAttempts?: number;
}

/** True when the body is a bot-challenge interstitial rather than content. */
function looksBlocked(status: number, body: string): boolean {
    if (status === 403 || status === 429) return true;
    if (status !== 200) return false;
    if (body.length > 12_000) return false;
    return /captcha-delivery\.com|geo\.captcha|Please enable JS|DataDome/i.test(body);
}

function jitter(minMs: number, maxMs: number): Promise<void> {
    const ms = minMs + Math.floor(Math.random() * (maxMs - minMs));
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export class G2Client {
    private readonly getProxyUrl: G2ClientOptions['getProxyUrl'];
    private readonly log: G2ClientOptions['log'];
    private readonly maxAttempts: number;
    private readonly jar = new Map<string, string>();
    private dispatcher: Dispatcher | null = null;
    private warm = false;

    constructor(options: G2ClientOptions) {
        this.getProxyUrl = options.getProxyUrl;
        this.log = options.log;
        this.maxAttempts = options.maxAttempts ?? FETCH_ATTEMPTS;
    }

    /** Establish the session once for the whole run. */
    async warmUp(): Promise<void> {
        if (this.warm) return;
        await this.get(`${BASE}/llms.txt`);
        this.warm = true;
        this.log('Catalog session ready');
    }

    async close(): Promise<void> {
        if (this.dispatcher instanceof ProxyAgent) {
            await this.dispatcher.close().catch(() => undefined);
        }
        this.dispatcher = null;
    }

    /** Rebuild the route so a refused attempt gets a fresh exit address. */
    private async refreshRoute(): Promise<void> {
        if (this.dispatcher instanceof ProxyAgent) {
            await this.dispatcher.close().catch(() => undefined);
        }
        this.dispatcher = null;
        await jitter(200, 600);
    }

    private async ensureDispatcher(): Promise<Dispatcher | undefined> {
        if (this.dispatcher) return this.dispatcher;
        const proxyUrl = await this.getProxyUrl().catch(() => undefined);
        if (!proxyUrl) return undefined;
        this.dispatcher = new ProxyAgent(proxyUrl);
        return this.dispatcher;
    }

    private cookieHeader(): string {
        return [...this.jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
    }

    private absorbCookies(res: { headers: { getSetCookie?: () => string[] } }): void {
        const cookies = res.headers.getSetCookie?.() ?? [];
        for (const raw of cookies) {
            const first = raw.split(';')[0]?.trim() ?? '';
            const eq = first.indexOf('=');
            if (eq > 0) this.jar.set(first.slice(0, eq), first.slice(eq + 1));
        }
    }

    /**
     * GET one page. Resolves with a result object and never throws — a refused
     * or failed request is reported, not raised, so one bad page cannot end a run.
     */
    async get(url: string, headers: Record<string, string> = {}): Promise<FetchResult> {
        let lastStatus = 0;

        for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
            const dispatcher = await this.ensureDispatcher();
            try {
                const cookie = this.cookieHeader();
                const res = await undiciFetch(url, {
                    ...(dispatcher ? { dispatcher } : {}),
                    redirect: 'follow',
                    headers: {
                        'user-agent': BROWSERS[attempt % BROWSERS.length],
                        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                        'accept-language': 'en-US,en;q=0.9',
                        'sec-ch-ua': '"Chromium";v="126", "Not.A/Brand";v="24", "Google Chrome";v="126"',
                        'sec-ch-ua-mobile': '?0',
                        'sec-ch-ua-platform': '"Windows"',
                        'sec-fetch-dest': 'document',
                        'sec-fetch-mode': 'navigate',
                        'sec-fetch-site': 'none',
                        'sec-fetch-user': '?1',
                        'upgrade-insecure-requests': '1',
                        ...(cookie ? { cookie } : {}),
                        ...headers,
                    },
                });

                lastStatus = res.status;
                this.absorbCookies(res);
                const body = await res.text();

                if (looksBlocked(res.status, body)) {
                    if (attempt < this.maxAttempts) {
                        await this.refreshRoute();
                        continue;
                    }
                    return { ok: false, status: res.status, body: '', blocked: true };
                }

                return { ok: res.ok, status: res.status, body, blocked: false };
            } catch {
                // Transport-level failure (timeout, reset). Sanitized: no URL, no host.
                if (attempt < this.maxAttempts) {
                    await this.refreshRoute();
                    continue;
                }
                return { ok: false, status: lastStatus, body: '', blocked: false };
            }
        }

        return { ok: false, status: lastStatus, body: '', blocked: false };
    }
}


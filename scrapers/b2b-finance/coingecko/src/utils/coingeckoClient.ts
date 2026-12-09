/**
 * CoinGecko collection core — lightweight live market feed with session
 * reuse and layered fallbacks. Never logs raw errors: callers present
 * sanitized, user-facing messages only.
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';

const BASE = 'https://api.coingecko.com';
const SITE = 'https://www.coingecko.com';

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

interface CoinGeckoClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

export interface FetchResult {
    ok: boolean;
    status: number;
    json: unknown | null;
}

export class CoinGeckoClient {
    private getProxyUrl: () => Promise<string | undefined>;
    private log: (message: string) => void;
    private warmedUp = false;
    private lastCall = 0;

    constructor(opts: CoinGeckoClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    private pickBrowser(): string {
        return BROWSERS[Math.floor(Math.random() * BROWSERS.length)];
    }

    /** Gentle pacing so large enrichments stay friendly to the live feed. */
    private async pace(minMs = 900): Promise<void> {
        const now = Date.now();
        const wait = minMs - (now - this.lastCall);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        this.lastCall = Date.now();
    }

    async fetchJson(path: string, retryOnLimit = true): Promise<FetchResult> {
        await this.pace();
        const dispatcher = await this.getProxyUrl()
            .then((proxyUrl) => (proxyUrl ? new ProxyAgent(proxyUrl) : undefined))
            .catch(() => undefined);
        try {
            const resp = await undiciFetch(`${BASE}${path}`, {
                headers: {
                    'User-Agent': this.pickBrowser(),
                    Accept: 'application/json',
                    'Accept-Language': 'en-US,en;q=0.9',
                },
                dispatcher,
                redirect: 'follow',
            } as Parameters<typeof undiciFetch>[1]);
            let json: unknown | null = null;
            try {
                json = JSON.parse(await resp.text()) as unknown;
            } catch {
                json = null;
            }
            if (resp.status === 429 && retryOnLimit) {
                // Back off and retry once on rate limiting, then report a clean miss.
                await new Promise((r) => setTimeout(r, 15000));
                return this.fetchJson(path, false);
            }
            if (resp.status === 429) {
                return { ok: false, status: 429, json: null };
            }
            return { ok: resp.ok, status: resp.status, json };
        } catch {
            // Deliberately swallow the raw error (it can leak connection details).
            return { ok: false, status: 0, json: null };
        }
    }

    /** Warm up: verify the live feed is reachable before collecting. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log('Establishing a fresh session…');
        const result = await this.fetchJson('/api/v3/ping');
        if (result.ok) {
            this.log('Session ready');
            this.warmedUp = true;
        } else {
            this.log('Session warm-up was inconclusive — proceeding anyway');
        }
    }

    async getMarkets(params: {
        vsCurrency: string;
        order: string;
        perPage: number;
        page: number;
        category?: string;
    }): Promise<Record<string, unknown>[]> {
        const qs = new URLSearchParams({
            vs_currency: params.vsCurrency,
            order: params.order,
            per_page: String(params.perPage),
            page: String(params.page),
            sparkline: 'false',
            price_change_percentage: '24h',
        });
        if (params.category) qs.set('category', params.category);
        const res = await this.fetchJson(`/api/v3/coins/markets?${qs.toString()}`);
        if (!res.ok || !Array.isArray(res.json)) return [];
        return res.json as Record<string, unknown>[];
    }

    async searchCoins(query: string): Promise<Record<string, unknown>[]> {
        const res = await this.fetchJson(`/api/v3/search?query=${encodeURIComponent(query)}`);
        const obj = (res.json ?? {}) as Record<string, unknown>;
        const coins = (obj as Record<string, unknown>).coins;
        if (!res.ok || !Array.isArray(coins)) return [];
        return coins as Record<string, unknown>[];
    }

    async getCoinDetail(id: string): Promise<Record<string, unknown> | null> {
        const qs = new URLSearchParams({
            localization: 'false',
            tickers: 'false',
            market_data: 'true',
            community_data: 'false',
            developer_data: 'false',
            sparkline: 'false',
        });
        const res = await this.fetchJson(`/api/v3/coins/${encodeURIComponent(id)}?${qs.toString()}`);
        if (!res.ok || !res.json || typeof res.json !== 'object') return null;
        return res.json as Record<string, unknown>;
    }

    async getTrending(): Promise<Record<string, unknown>[]> {
        const res = await this.fetchJson('/api/v3/search/trending');
        const obj = (res.json ?? {}) as Record<string, unknown>;
        const coins = (obj as Record<string, unknown>).coins;
        if (!res.ok || !Array.isArray(coins)) return [];
        return (coins as Record<string, unknown>[])
            .map((c) => (c as Record<string, unknown>).item)
            .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object');
    }

    async getExchanges(perPage: number, page: number): Promise<Record<string, unknown>[]> {
        const res = await this.fetchJson(
            `/api/v3/exchanges?per_page=${perPage}&page=${page}`,
        );
        if (!res.ok || !Array.isArray(res.json)) return [];
        return res.json as Record<string, unknown>[];
    }

    async getExchangeDetail(id: string): Promise<Record<string, unknown> | null> {
        const res = await this.fetchJson(`/api/v3/exchanges/${encodeURIComponent(id)}`);
        if (!res.ok || !res.json || typeof res.json !== 'object') return null;
        return res.json as Record<string, unknown>;
    }

    coinUrl(id: string): string {
        return `${SITE}/en/coins/${encodeURIComponent(id)}`;
    }

    exchangeUrl(id: string): string {
        return `${SITE}/en/exchanges/${encodeURIComponent(id)}`;
    }
}

/** Extract a coin id from a CoinGecko coin URL slug. */
export function coinIdFromUrl(url: string): string | null {
    const m = url.match(/coingecko\.com\/en\/coins\/([a-z0-9\-_]+)/i);
    return m?.[1]?.toLowerCase() ?? null;
}

/** Extract an exchange id from a CoinGecko exchange URL slug. */
export function exchangeIdFromUrl(url: string): string | null {
    const m = url.match(/coingecko\.com\/en\/exchanges\/([a-z0-9\-_]+)/i);
    return m?.[1]?.toLowerCase() ?? null;
}

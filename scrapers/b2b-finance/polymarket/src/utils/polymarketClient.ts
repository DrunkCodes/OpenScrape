/**
 * Polymarket collection core — lightweight structured catalog over pure HTTP
 * with session reuse and layered fallbacks. Never logs raw errors:
 * callers present sanitized, user-facing messages only.
 *
 * Data hosts (public, no browser at runtime):
 * - market catalog + search + profiles
 * - wallet activity / positions / market trades
 * - best-effort live book snapshots for open markets
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';

const GAMMA = 'https://gamma-api.polymarket.com';
const DATA_API = 'https://data-api.polymarket.com';
const CLOB = 'https://clob.polymarket.com';

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

interface PolymarketClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

export interface SearchResult {
    markets: Record<string, unknown>[];
    events: Record<string, unknown>[];
}

function readApiKeys(): string[] {
    const out: string[] = [];
    const push = (v: string | undefined) => {
        if (!v) return;
        for (const part of v.split(/[\n,;]+/)) {
            const k = part.trim().replace(/^['"]|['"]$/g, '');
            if (k && !/YOUR_|PASTE_|REPLACE_|REQUIRED_/i.test(k) && !out.includes(k)) out.push(k);
        }
    };
    push(process.env.POLY_API_KEYS);
    push(process.env.POLY_API_KEY);
    push(process.env.HERMES_POLY_API_KEY);
    push(process.env.HERMES_POLY_API_KEY_2);
    return out;
}

export class PolymarketClient {
    private getProxyUrl: () => Promise<string | undefined>;
    private log: (message: string) => void;
    private warmedUp = false;
    private apiKeys: string[];
    private keyIndex = 0;

    constructor(opts: PolymarketClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
        this.apiKeys = readApiKeys();
    }

    private pickBrowser(): string {
        return BROWSERS[Math.floor(Math.random() * BROWSERS.length)];
    }

    private nextApiKey(): string | undefined {
        if (!this.apiKeys.length) return undefined;
        const k = this.apiKeys[this.keyIndex % this.apiKeys.length];
        this.keyIndex += 1;
        return k;
    }

    private async fetchJson(url: string, opts: { withKey?: boolean } = {}): Promise<unknown | null> {
        const dispatcher = await this.getProxyUrl()
            .then((proxyUrl) => (proxyUrl ? new ProxyAgent(proxyUrl) : undefined))
            .catch(() => undefined);
        const headers: Record<string, string> = {
            'User-Agent': this.pickBrowser(),
            Accept: 'application/json',
            'Accept-Language': 'en-US,en;q=0.9',
        };
        if (opts.withKey !== false) {
            const key = this.nextApiKey();
            if (key) headers['POLY_API_KEY'] = key;
        }
        try {
            const resp = await undiciFetch(url, { headers, dispatcher } as Parameters<typeof undiciFetch>[1]);
            if (!resp.ok) return null;
            const text = await resp.text();
            if (!text) return null;
            try {
                return JSON.parse(text) as unknown;
            } catch {
                return null;
            }
        } catch {
            return null;
        }
    }

    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log('Establishing a fresh session…');
        const data = await this.fetchJson(`${GAMMA}/events?limit=1&active=true&closed=false`);
        if (data) {
            this.log('Session ready');
            this.warmedUp = true;
        } else {
            this.log('Session warm-up was inconclusive — proceeding anyway');
        }
    }

    async searchMarkets(query: string, limit: number, includeClosed: boolean): Promise<Record<string, unknown>[]> {
        const url = `${GAMMA}/public-search?q=${encodeURIComponent(query)}&limit=${Math.min(Math.max(limit, 1), 50)}`;
        const data = (await this.fetchJson(url, { withKey: false })) as {
            events?: Record<string, unknown>[];
            markets?: Record<string, unknown>[];
        } | null;
        if (!data) return [];
        const out: Record<string, unknown>[] = [];
        const seen = new Set<string>();
        for (const ev of data.events ?? []) {
            const evMarkets = Array.isArray(ev.markets) ? (ev.markets as Record<string, unknown>[]) : [];
            for (const m of evMarkets) {
                const flat = this.flattenEventMarket(ev, m);
                const cid = String(flat.condition_id ?? flat.market_id ?? '');
                if (cid && seen.has(cid)) continue;
                if (cid) seen.add(cid);
                if (!includeClosed && (flat.closed === true || flat.active === false)) continue;
                out.push(flat);
                if (out.length >= limit) return out;
            }
        }
        // Some queries return top-level markets instead of events
        for (const m of data.markets ?? []) {
            const flat = this.flattenMarket(m, null);
            const cid = String(flat.condition_id ?? flat.market_id ?? '');
            if (cid && seen.has(cid)) continue;
            if (cid) seen.add(cid);
            if (!includeClosed && (flat.closed === true || flat.active === false)) continue;
            out.push(flat);
            if (out.length >= limit) return out;
        }
        return out.slice(0, limit);
    }

    async getEventBySlug(slug: string): Promise<Record<string, unknown> | null> {
        const data = (await this.fetchJson(`${GAMMA}/events/slug/${encodeURIComponent(slug)}`, {
            withKey: false,
        })) as Record<string, unknown> | null;
        if (!data || typeof data !== 'object') return null;
        return data;
    }

    async getMarketByConditionId(conditionId: string): Promise<Record<string, unknown> | null> {
        const data = (await this.fetchJson(`${GAMMA}/markets/${encodeURIComponent(conditionId)}`, {
            withKey: false,
        })) as Record<string, unknown> | null;
        if (data && typeof data === 'object' && (data as Record<string, unknown>).conditionId) return data;
        // Fallback: search markets list by condition id
        const list = (await this.fetchJson(
            `${GAMMA}/markets?condition_id=${encodeURIComponent(conditionId)}&limit=5`,
            { withKey: false },
        )) as Record<string, unknown>[] | null;
        if (Array.isArray(list) && list.length) return list[0];
        return null;
    }

    async getMarketBySlug(slug: string): Promise<Record<string, unknown> | null> {
        const list = (await this.fetchJson(`${GAMMA}/markets?slug=${encodeURIComponent(slug)}&limit=5`, {
            withKey: false,
        })) as Record<string, unknown>[] | null;
        if (Array.isArray(list) && list.length) return list[0];
        return null;
    }

    flattenEventMarket(ev: Record<string, unknown>, m: Record<string, unknown>): Record<string, unknown> {
        const flat = this.flattenMarket(m, ev);
        return flat;
    }

    flattenMarket(m: Record<string, unknown>, ev: Record<string, unknown> | null): Record<string, unknown> {
        return {
            ...m,
            _event: ev ?? undefined,
            event_id: (ev?.id as string) ?? (m.eventId as string) ?? null,
            event_slug: (ev?.slug as string) ?? (m.eventSlug as string) ?? null,
            event_title: (ev?.title as string) ?? null,
            event_tags: (ev as Record<string, unknown> | null)?.tags ?? (ev as Record<string, unknown> | null)?.series ?? null,
            market_id: (m.id as string) ?? null,
            condition_id: (m.conditionId as string) ?? (m.condition_id as string) ?? null,
        };
    }

    async getMarketTrades(conditionId: string, limit: number): Promise<Record<string, unknown>[]> {
        const urls = [
            `${DATA_API}/trades?market=${encodeURIComponent(conditionId)}&limit=${Math.min(limit, 200)}`,
            `${DATA_API}/trades?conditionId=${encodeURIComponent(conditionId)}&limit=${Math.min(limit, 200)}`,
        ];
        for (const url of urls) {
            const data = await this.fetchJson(url);
            if (Array.isArray(data) && data.length) return data as Record<string, unknown>[];
            if (data && typeof data === 'object') {
                const rows = (data as Record<string, unknown>).trades ?? (data as Record<string, unknown>).data;
                if (Array.isArray(rows) && rows.length) return rows as Record<string, unknown>[];
            }
        }
        return [];
    }

    async getWalletActivity(wallet: string, limit: number, offset = 0): Promise<Record<string, unknown>[]> {
        const url = `${DATA_API}/activity?user=${encodeURIComponent(wallet.toLowerCase())}&limit=${Math.min(limit, 500)}&offset=${offset}`;
        const data = await this.fetchJson(url);
        if (Array.isArray(data)) return data as Record<string, unknown>[];
        return [];
    }

    async getWalletPositions(wallet: string, limit: number): Promise<Record<string, unknown>[]> {
        const url =
            `${DATA_API}/positions?user=${encodeURIComponent(wallet.toLowerCase())}` +
            `&sizeThreshold=1&limit=${Math.min(limit, 500)}&sortBy=CURRENT&sortDirection=DESC`;
        const data = await this.fetchJson(url);
        if (Array.isArray(data)) return data as Record<string, unknown>[];
        return [];
    }

    async getWalletProfile(wallet: string): Promise<Record<string, unknown> | null> {
        const url = `${GAMMA}/public-profile?address=${encodeURIComponent(wallet)}`;
        const data = (await this.fetchJson(url, { withKey: false })) as Record<string, unknown> | null;
        if (data && typeof data === 'object') return data;
        return null;
    }

    /** Best-effort live book snapshot for an open market. Null when closed/unavailable. */
    async getOrderBookSnapshot(tokenIds: string[]): Promise<Record<string, unknown> | null> {
        if (!tokenIds.length) return null;
        const books: Record<string, unknown> = {};
        for (const tokenId of tokenIds.slice(0, 4)) {
            const book = await this.fetchJson(`${CLOB}/book?token_id=${encodeURIComponent(tokenId)}`, {
                withKey: false,
            });
            if (book && typeof book === 'object') {
                books[tokenId] = book;
            } else {
                const mid = await this.fetchJson(`${CLOB}/midpoint?token_id=${encodeURIComponent(tokenId)}`, {
                    withKey: false,
                });
                if (mid && typeof mid === 'object') books[tokenId] = { midpoint: mid };
            }
        }
        return Object.keys(books).length ? { books } : null;
    }
}

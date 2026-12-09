import type {
    TopCoinsRecord, CoinSearchRecord, CoinDetailsRecord, TrendingRecord,
    ExchangesRecord, UrlScrapeRecord,
} from '../types.js';

export function nowIso(): string { return new Date().toISOString(); }

export function num(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const n = Number.parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
}

export function s(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function obj(v: unknown): Record<string, unknown> | undefined {
    return (v && typeof v === 'object' && !Array.isArray(v)) ? v as Record<string, unknown> : undefined;
}

function stripHtml(html: string): string {
    return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function coinUrl(id: string | null): string {
    return id ? `https://www.coingecko.com/en/coins/${id}` : 'https://www.coingecko.com/';
}

function exchangeUrl(id: string | null): string {
    return id ? `https://www.coingecko.com/en/exchanges/${id}` : 'https://www.coingecko.com/';
}

function detailBits(detail: Record<string, unknown> | null): {
    description: string | null; categories: string[]; homepage: string | null;
    genesis_date: string | null; up: number | null; down: number | null;
} {
    if (!detail) {
        return { description: null, categories: [], homepage: null, genesis_date: null, up: null, down: null };
    }
    const descObj = obj(detail.description);
    const rawDesc = s(descObj?.en);
    const links = obj(detail.links);
    const homeArr = Array.isArray(links?.homepage) ? (links?.homepage as unknown[]) : [];
    const sentiment = obj(detail.sentiment_votes_up_percentage) ?? obj(detail.sentiment_votes_down_percentage);
    void sentiment;
    return {
        description: rawDesc ? stripHtml(rawDesc).slice(0, 1200) : null,
        categories: Array.isArray(detail.categories)
            ? (detail.categories as unknown[]).filter((c): c is string => typeof c === 'string')
            : [],
        homepage: s(homeArr.find((h) => typeof h === 'string' && (h as string).startsWith('http'))),
        genesis_date: s(detail.genesis_date),
        up: num(detail.sentiment_votes_up_percentage),
        down: num(detail.sentiment_votes_down_percentage),
    };
}

/* ── Top coins (market card; enriched in place) ── */

export function mapMarketCoin(
    item: Record<string, unknown>, position: number, vsCurrency: string,
    detail: Record<string, unknown> | null = null,
): TopCoinsRecord {
    const id = s(item.id);
    const bits = detailBits(detail);
    return {
        featureType: 'top_coins', scrapedAt: nowIso(), url: coinUrl(id),
        coin_id: id, symbol: s(item.symbol)?.toLowerCase() ?? s(item.symbol), name: s(item.name),
        image: s(item.image),
        current_price: num(item.current_price), market_cap: num(item.market_cap),
        market_cap_rank: num(item.market_cap_rank), fully_diluted_valuation: num(item.fully_diluted_valuation),
        total_volume: num(item.total_volume), high_24h: num(item.high_24h), low_24h: num(item.low_24h),
        price_change_24h: num(item.price_change_24h),
        price_change_percentage_24h: num(item.price_change_percentage_24h),
        market_cap_change_24h: num(item.market_cap_change_24h),
        market_cap_change_percentage_24h: num(item.market_cap_change_percentage_24h),
        circulating_supply: num(item.circulating_supply), total_supply: num(item.total_supply),
        max_supply: num(item.max_supply),
        ath: num(item.ath), ath_change_percentage: num(item.ath_change_percentage), ath_date: s(item.ath_date),
        atl: num(item.atl), atl_change_percentage: num(item.atl_change_percentage), atl_date: s(item.atl_date),
        last_updated: s(item.last_updated), vs_currency: vsCurrency.toLowerCase(),
        position, detailsFetched: detail !== null,
        description: bits.description, categories: bits.categories, homepage: bits.homepage,
        genesis_date: bits.genesis_date,
        sentiment_votes_up_percentage: bits.up, sentiment_votes_down_percentage: bits.down,
    };
}

/* ── Search ── */

export function mapSearchCoin(
    item: Record<string, unknown>, position: number, vsCurrency: string,
    market: Record<string, unknown> | null = null,
    detail: Record<string, unknown> | null = null,
): CoinSearchRecord {
    const id = s(item.id);
    const bits = detailBits(detail);
    const cats = bits.categories.length ? bits.categories : [];
    return {
        featureType: 'coin_search', scrapedAt: nowIso(), url: coinUrl(id),
        coin_id: id, symbol: s(item.symbol), name: s(item.name),
        market_cap_rank: num(item.market_cap_rank),
        image: s(item.large) ?? s(item.thumb),
        current_price: market ? num(market.current_price) : null,
        market_cap: market ? num(market.market_cap) : null,
        price_change_percentage_24h: market ? num(market.price_change_percentage_24h) : null,
        vs_currency: vsCurrency.toLowerCase(),
        position, detailsFetched: market !== null || detail !== null,
        description: bits.description, categories: cats,
        homepage: bits.homepage,
    };
}

/* ── Coin detail ── */

export function mapCoinDetail(
    detail: Record<string, unknown>, vsCurrency: string,
): CoinDetailsRecord {
    const id = s(detail.id);
    const md = obj(detail.market_data);
    const img = obj(detail.image);
    const bits = detailBits(detail);
    const cur = md ? (obj(md.current_price)?.[vsCurrency.toLowerCase()] ?? obj(md.current_price)?.usd) : null;
    const cap = md ? (obj(md.market_cap)?.[vsCurrency.toLowerCase()] ?? obj(md.market_cap)?.usd) : null;
    const vol = md ? (obj(md.total_volume)?.[vsCurrency.toLowerCase()] ?? obj(md.total_volume)?.usd) : null;
    const high = md ? (obj(md.high_24h)?.[vsCurrency.toLowerCase()] ?? obj(md.high_24h)?.usd) : null;
    const low = md ? (obj(md.low_24h)?.[vsCurrency.toLowerCase()] ?? obj(md.low_24h)?.usd) : null;
    const athO = md ? obj(md.ath) : undefined;
    const atlO = md ? obj(md.atl) : undefined;
    const athD = md ? obj(md.ath_date) : undefined;
    const atlD = md ? obj(md.atl_date) : undefined;
    const lc = vsCurrency.toLowerCase();
    return {
        featureType: 'coin_details', scrapedAt: nowIso(), url: coinUrl(id),
        coin_id: id, symbol: s(detail.symbol), name: s(detail.name),
        image: s(img?.large) ?? s(img?.small) ?? s(img?.thumb),
        description: bits.description, categories: bits.categories, homepage: bits.homepage,
        genesis_date: bits.genesis_date, hashing_algorithm: s(detail.hashing_algorithm),
        current_price: num(cur), market_cap: num(cap),
        market_cap_rank: num(detail.market_cap_rank) ?? num(md?.market_cap_rank),
        total_volume: num(vol), high_24h: num(high), low_24h: num(low),
        price_change_24h: num(md?.price_change_24h),
        price_change_percentage_24h: num(obj(md?.price_change_percentage_24h)?.[lc])
            ?? num(md?.price_change_percentage_24h_in_currency
                ? obj(md.price_change_percentage_24h_in_currency)?.[lc] : null),
        ath: num((athO as Record<string, unknown> | undefined)?.[lc] ?? (athO as Record<string, unknown> | undefined)?.usd),
        ath_change_percentage: num(((md?.ath_change_percentage ?? {}) as Record<string, unknown>)[lc] ?? ((md?.ath_change_percentage ?? {}) as Record<string, unknown>).usd),
        ath_date: s((athD as Record<string, unknown> | undefined)?.[lc] ?? (athD as Record<string, unknown> | undefined)?.usd),
        atl: num((atlO as Record<string, unknown> | undefined)?.[lc] ?? (atlO as Record<string, unknown> | undefined)?.usd),
        atl_change_percentage: num(((md?.atl_change_percentage ?? {}) as Record<string, unknown>)[lc] ?? ((md?.atl_change_percentage ?? {}) as Record<string, unknown>).usd),
        atl_date: s((atlD as Record<string, unknown> | undefined)?.[lc] ?? (atlD as Record<string, unknown> | undefined)?.usd),
        circulating_supply: num(md?.circulating_supply), total_supply: num(md?.total_supply), max_supply: num(md?.max_supply),
        last_updated: s(detail.last_updated),
        vs_currency: lc,
        sentiment_votes_up_percentage: bits.up, sentiment_votes_down_percentage: bits.down,
    };
}

/* ── Trending ── */

export function mapTrending(item: Record<string, unknown>, position: number): TrendingRecord {
    const id = s(item.id);
    const data = obj(item.data) ?? {};
    return {
        featureType: 'trending', scrapedAt: nowIso(), url: coinUrl(id),
        coin_id: id, symbol: s(item.symbol), name: s(item.name),
        market_cap_rank: num(item.market_cap_rank),
        image: s(item.large) ?? s(item.small) ?? s(item.thumb),
        current_price: num(data.price),
        price_change_percentage_24h: num(obj(data.price_change_percentage_24h)?.usd),
        score: num(item.score), position,
    };
}

/* ── Exchanges ── */

export function mapExchange(item: Record<string, unknown>, position: number): ExchangesRecord {
    const id = s(item.id);
    const name = s(item.name);
    return {
        featureType: 'exchanges', scrapedAt: nowIso(), url: exchangeUrl(id),
        exchange_id: id, exchange_name: name,
        country: s(item.country), year_established: num(item.year_established),
        description: s(item.description)?.slice(0, 800) ?? null,
        image: s(item.image),
        trust_score: num(item.trust_score), trust_score_rank: num(item.trust_score_rank),
        trade_volume_24h_btc: num(item.trade_volume_24h_btc),
        position,
    };
}

/* ── URL scrape ── */

export function mapUrlScrape(
    kind: 'coin' | 'exchange' | 'unknown', url: string,
    payload: Record<string, unknown> | null,
): UrlScrapeRecord {
    if (kind === 'coin' && payload) {
        const md = obj(payload.market_data);
        return {
            featureType: 'scrape_by_url', scrapedAt: nowIso(), url, pageType: 'coin',
            coin_id: s(payload.id), exchange_id: null,
            name: s(payload.name), symbol: s(payload.symbol),
            current_price: num(obj(md?.current_price)?.usd),
            market_cap: num(obj(md?.market_cap)?.usd),
            trust_score: null, data: {},
        };
    }
    if (kind === 'exchange' && payload) {
        return {
            featureType: 'scrape_by_url', scrapedAt: nowIso(), url, pageType: 'exchange',
            coin_id: null, exchange_id: s(payload.id),
            name: s(payload.name), symbol: null,
            current_price: null, market_cap: null,
            trust_score: num(payload.trust_score), data: {},
        };
    }
    return {
        featureType: 'scrape_by_url', scrapedAt: nowIso(), url, pageType: 'unknown',
        coin_id: null, exchange_id: null, name: null, symbol: null,
        current_price: null, market_cap: null, trust_score: null, data: {},
    };
}

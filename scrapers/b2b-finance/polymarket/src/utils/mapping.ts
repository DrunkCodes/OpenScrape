import type {
    MarketSearchRecord,
    MarketDetailsRecord,
    MarketTradeRecord,
    MarketOutcome,
    WalletActivityRecord,
    WalletPositionRecord,
    TraderProfileRecord,
    UrlScrapeRecord,
} from '../types.js';

export function nowIso(): string {
    return new Date().toISOString();
}

export function parseNumber(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const n = Number.parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
}

export function s(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function arr(v: unknown): unknown[] {
    return Array.isArray(v) ? v : [];
}

function parseJsonArray(v: unknown): string[] {
    if (Array.isArray(v)) return v.map((x) => String(x));
    if (typeof v === 'string' && v.trim()) {
        try {
            const p: unknown = JSON.parse(v);
            if (Array.isArray(p)) return p.map((x) => String(x));
        } catch {
            return [];
        }
    }
    return [];
}

function parseNumArray(v: unknown): (number | null)[] {
    if (Array.isArray(v)) return v.map((x) => parseNumber(x));
    if (typeof v === 'string' && v.trim()) {
        try {
            const p: unknown = JSON.parse(v);
            if (Array.isArray(p)) return p.map((x) => parseNumber(x));
        } catch {
            return [];
        }
    }
    return [];
}

function eventUrl(slug: string | null): string {
    return slug ? `https://polymarket.com/event/${slug}` : 'https://polymarket.com/';
}

function marketUrl(slug: string | null, eventSlug: string | null): string {
    if (slug) return `https://polymarket.com/market/${slug}`;
    return eventUrl(eventSlug);
}

function toIso(v: unknown): string | null {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number' && Number.isFinite(v)) {
        const ms = v > 1e12 ? v : v * 1000;
        const d = new Date(ms);
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    if (typeof v === 'string' && v.trim()) {
        const d = new Date(v.trim());
        return Number.isNaN(d.getTime()) ? v.trim() : d.toISOString();
    }
    return null;
}

function tagsOf(ev: unknown): string[] {
    if (!ev || typeof ev !== 'object') return [];
    const e = ev as Record<string, unknown>;
    const tags = e.tags;
    if (Array.isArray(tags)) {
        return tags
            .map((t) => (typeof t === 'string' ? t : (t as Record<string, unknown>)?.label ?? (t as Record<string, unknown>)?.slug))
            .filter((x): x is string => typeof x === 'string' && !!x);
    }
    return [];
}

/* ── Search card ──────────────────────────────────────────── */

export function mapMarketSearch(flat: Record<string, unknown>, position: number): MarketSearchRecord {
    const eventSlug = s(flat.event_slug) ?? s((flat._event as Record<string, unknown> | undefined)?.slug);
    const slug = s(flat.slug);
    const outcomes = parseJsonArray(flat.outcomes);
    const prices = parseNumArray(flat.outcomePrices ?? flat.outcome_prices);
    const volume = parseNumber(flat.volumeNum ?? flat.volume);
    const liquidity = parseNumber(flat.liquidity);
    const bestBid = parseNumber(flat.bestBid ?? flat.best_bid);
    const bestAsk = parseNumber(flat.bestAsk ?? flat.best_ask);
    const spread = parseNumber(flat.spread);
    const ev = flat._event as Record<string, unknown> | undefined;
    return {
        featureType: 'market_search',
        scrapedAt: nowIso(),
        url: marketUrl(slug, eventSlug),
        event_id: s(flat.event_id) ?? s(ev?.id),
        event_slug: eventSlug,
        event_title: s(flat.event_title) ?? s(ev?.title),
        market_id: s(flat.market_id) ?? s(flat.id),
        condition_id: s(flat.condition_id) ?? s(flat.conditionId),
        question: s(flat.question),
        slug,
        outcomes,
        outcome_prices: prices,
        last_trade_price: parseNumber(flat.lastTradePrice ?? flat.last_trade_price),
        best_bid: bestBid,
        best_ask: bestAsk,
        spread,
        volume,
        liquidity,
        active: typeof flat.active === 'boolean' ? flat.active : null,
        closed: typeof flat.closed === 'boolean' ? flat.closed : null,
        end_date: s(flat.endDateIso ?? flat.endDate ?? flat.end_date),
        image: s(flat.image) ?? s(ev?.image),
        event_url: eventUrl(eventSlug),
        description: s(flat.description ?? ev?.description)?.slice(0, 500) ?? null,
        resolution_source: s(flat.resolutionSource) ?? null,
        tags: tagsOf(flat._event ?? ev),
        position,
        detailsFetched: false,
    };
}

/* ── Market details ───────────────────────────────────────── */

export function mapMarketDetails(
    flat: Record<string, unknown>,
    ev: Record<string, unknown> | null,
    orderBook: Record<string, unknown> | null,
    url: string,
): MarketDetailsRecord {
    const eventSlug = s(flat.event_slug) ?? s(ev?.slug);
    const slug = s(flat.slug);
    const outcomes = parseJsonArray(flat.outcomes);
    const prices = parseNumArray(flat.outcomePrices ?? flat.outcome_prices);
    const tokenIds = parseJsonArray(flat.clobTokenIds);
    const mapped: MarketOutcome[] = outcomes.map((name, i) => ({
        name,
        price: prices[i] ?? null,
        token_id: tokenIds[i] ?? null,
    }));
    return {
        featureType: 'market_details',
        scrapedAt: nowIso(),
        url,
        event_id: s(flat.event_id) ?? s(ev?.id),
        event_slug: eventSlug,
        event_title: s(flat.event_title) ?? s(ev?.title),
        market_id: s(flat.market_id) ?? s(flat.id),
        condition_id: s(flat.condition_id) ?? s(flat.conditionId),
        question: s(flat.question),
        slug,
        outcomes: mapped,
        outcome_prices: prices,
        last_trade_price: parseNumber(flat.lastTradePrice),
        best_bid: parseNumber(flat.bestBid),
        best_ask: parseNumber(flat.bestAsk),
        spread: parseNumber(flat.spread),
        volume: parseNumber(flat.volumeNum ?? flat.volume),
        volume_24h: parseNumber(flat.volume24hr ?? flat.volume_24h),
        volume_1wk: parseNumber(flat.volume1wk),
        volume_1mo: parseNumber(flat.volume1mo),
        liquidity: parseNumber(flat.liquidity),
        active: typeof flat.active === 'boolean' ? flat.active : null,
        closed: typeof flat.closed === 'boolean' ? flat.closed : null,
        accepting_orders: typeof flat.acceptingOrders === 'boolean' ? flat.acceptingOrders : null,
        end_date: s(flat.endDateIso ?? flat.endDate),
        start_date: s(flat.startDateIso ?? flat.startDate),
        image: s(flat.image) ?? s(ev?.image),
        description: s(flat.description ?? ev?.description),
        resolution_source: s(flat.resolutionSource) ?? null,
        tags: tagsOf(ev ?? flat._event),
        order_book: orderBook,
    };
}

/* ── Trades ───────────────────────────────────────────────── */

export function mapTrade(row: Record<string, unknown>, position: number): MarketTradeRecord {
    const cid = s(row.conditionId ?? row.condition_id);
    const slug = s(row.slug);
    const eventSlug = s(row.eventSlug);
    return {
        featureType: 'market_trades',
        scrapedAt: nowIso(),
        url: eventSlug ? `https://polymarket.com/event/${eventSlug}` : 'https://polymarket.com/',
        condition_id: cid,
        market_slug: slug,
        event_slug: eventSlug,
        question: s(row.title ?? row.question),
        outcome: s(row.outcome),
        side: s(row.side),
        price: parseNumber(row.price),
        size: parseNumber(row.size),
        usdc_size: parseNumber(row.usdcSize ?? row.usdc_size),
        timestamp: toIso(row.timestamp),
        trader: s(row.proxyWallet ?? row.owner ?? row.user ?? row.maker ?? row.taker),
        trader_pseudonym: s(row.pseudonym ?? row.name),
        transaction_hash: s(row.transactionHash ?? row.txHash),
        position,
    };
}

/* ── Wallet ───────────────────────────────────────────────── */

export function mapWalletActivity(row: Record<string, unknown>, wallet: string, position: number): WalletActivityRecord {
    const rawType = String(row.type ?? '').toUpperCase();
    const side = String(row.side ?? '').toUpperCase();
    const tradeType = rawType === 'TRADE' ? (side === 'SELL' ? 'SELL' : 'BUY') : rawType || null;
    const eventSlug = s(row.eventSlug);
    const slug = s(row.slug);
    return {
        featureType: 'wallet_activity',
        scrapedAt: nowIso(),
        url: `https://polymarket.com/profile/${wallet}`,
        wallet: wallet.toLowerCase(),
        trade_type: tradeType,
        side: side || null,
        condition_id: s(row.conditionId ?? row.condition_id),
        market_slug: slug,
        event_slug: eventSlug,
        question: s(row.title ?? row.question),
        outcome: s(row.outcome),
        price: parseNumber(row.price),
        usdc_size: parseNumber(row.usdcSize ?? row.usdc_size),
        size: parseNumber(row.size),
        timestamp: toIso(row.timestamp),
        transaction_hash: s(row.transactionHash ?? row.txHash),
        position,
    };
}

export function mapWalletPosition(row: Record<string, unknown>, wallet: string, position: number): WalletPositionRecord {
    return {
        featureType: 'wallet_positions',
        scrapedAt: nowIso(),
        url: `https://polymarket.com/profile/${wallet}`,
        wallet: wallet.toLowerCase(),
        condition_id: s(row.conditionId ?? row.condition_id),
        market_slug: s(row.slug),
        event_slug: s(row.eventSlug),
        question: s(row.title ?? row.question),
        outcome: s(row.outcome),
        avg_price: parseNumber(row.avgPrice),
        current_price: parseNumber(row.curPrice ?? row.currentPrice),
        current_value: parseNumber(row.currentValue),
        cash_pnl: parseNumber(row.cashPnl),
        percent_pnl: parseNumber(row.percentPnl),
        size: parseNumber(row.size),
        redeemable: typeof row.redeemable === 'boolean' ? row.redeemable : null,
        position,
    };
}

export function mapTraderProfile(data: Record<string, unknown>, wallet: string): TraderProfileRecord {
    return {
        featureType: 'wallet_profile',
        scrapedAt: nowIso(),
        url: `https://polymarket.com/profile/${wallet}`,
        wallet: wallet.toLowerCase(),
        pseudonym: s(data.pseudonym),
        display_name: s(data.name),
        bio: s(arr(data.users as unknown)[0] ? ((arr(data.users as unknown)[0] as Record<string, unknown>).bio as string) : null) ?? null,
        verified: typeof data.verifiedBadge === 'boolean' ? (data.verifiedBadge as boolean) : null,
        taker_tier_name: s(data.takerTierName),
        weighted_volume: parseNumber(data.weightedVolume),
        created_at: s(data.createdAt),
    };
}

/* ── URL scrape ───────────────────────────────────────────── */

export function mapUrlScrapeKind(): UrlScrapeRecord {
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url: 'https://polymarket.com/',
        pageType: 'unknown',
        question: null,
        condition_id: null,
        slug: null,
        last_trade_price: null,
        volume: null,
        wallet: null,
        data: {},
    };
}

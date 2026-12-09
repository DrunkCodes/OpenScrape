export type FeatureType =
    | 'market_search'
    | 'market_details'
    | 'market_trades'
    | 'wallet_activity'
    | 'wallet_positions'
    | 'wallet_profile'
    | 'scrape_by_url';

export type WebhookFormat = 'json' | 'slack';

export interface ActorInput {
    enableMarketSearch?: boolean;
    enableMarketDetails?: boolean;
    enableMarketTrades?: boolean;
    enableWalletActivity?: boolean;
    enableWalletPositions?: boolean;
    enableWalletProfile?: boolean;
    enableScrapeByUrl?: boolean;

    searchQueries?: string[];
    searchQuery?: string;
    searchMaxResults?: number;
    searchIncludeClosed?: boolean;
    searchFetchFullDetails?: boolean;

    marketSlugs?: string[];
    conditionIds?: string[];
    marketUrls?: string[];
    includeOrderBook?: boolean;

    tradesMaxPerMarket?: number;

    walletAddresses?: string[];
    activityMaxPerWallet?: number;
    positionsMaxPerWallet?: number;

    scrapeUrls?: string[];

    webhookUrl?: string;
    webhookFormat?: WebhookFormat;

    proxyConfiguration?: Record<string, unknown>;
}

export interface PaywallInfo {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
}

export interface RunActorResult {
    totalPushed: number;
    spendingLimitReached: boolean;
    paywall: PaywallInfo;
}

export interface BaseRecord {
    featureType: FeatureType;
    scrapedAt: string;
    url: string;
}

export interface MarketOutcome {
    name: string;
    price: number | null;
    token_id: string | null;
}

export interface MarketSearchRecord extends BaseRecord {
    featureType: 'market_search';
    event_id: string | null;
    event_slug: string | null;
    event_title: string | null;
    market_id: string | null;
    condition_id: string | null;
    question: string | null;
    slug: string | null;
    outcomes: string[];
    outcome_prices: (number | null)[];
    last_trade_price: number | null;
    best_bid: number | null;
    best_ask: number | null;
    spread: number | null;
    volume: number | null;
    liquidity: number | null;
    active: boolean | null;
    closed: boolean | null;
    end_date: string | null;
    image: string | null;
    event_url: string;
    description: string | null;
    resolution_source: string | null;
    tags: string[];
    position: number;
    detailsFetched: boolean;
}

export interface MarketDetailsRecord extends BaseRecord {
    featureType: 'market_details';
    event_id: string | null;
    event_slug: string | null;
    event_title: string | null;
    market_id: string | null;
    condition_id: string | null;
    question: string | null;
    slug: string | null;
    outcomes: MarketOutcome[];
    outcome_prices: (number | null)[];
    last_trade_price: number | null;
    best_bid: number | null;
    best_ask: number | null;
    spread: number | null;
    volume: number | null;
    volume_24h: number | null;
    volume_1wk: number | null;
    volume_1mo: number | null;
    liquidity: number | null;
    active: boolean | null;
    closed: boolean | null;
    accepting_orders: boolean | null;
    end_date: string | null;
    start_date: string | null;
    image: string | null;
    description: string | null;
    resolution_source: string | null;
    tags: string[];
    order_book: Record<string, unknown> | null;
}

export interface MarketTradeRecord extends BaseRecord {
    featureType: 'market_trades';
    condition_id: string | null;
    market_slug: string | null;
    event_slug: string | null;
    question: string | null;
    outcome: string | null;
    side: string | null;
    price: number | null;
    size: number | null;
    usdc_size: number | null;
    timestamp: string | null;
    trader: string | null;
    trader_pseudonym: string | null;
    transaction_hash: string | null;
    position: number;
}

export interface WalletActivityRecord extends BaseRecord {
    featureType: 'wallet_activity';
    wallet: string;
    trade_type: string | null;
    side: string | null;
    condition_id: string | null;
    market_slug: string | null;
    event_slug: string | null;
    question: string | null;
    outcome: string | null;
    price: number | null;
    usdc_size: number | null;
    size: number | null;
    timestamp: string | null;
    transaction_hash: string | null;
    position: number;
}

export interface WalletPositionRecord extends BaseRecord {
    featureType: 'wallet_positions';
    wallet: string;
    condition_id: string | null;
    market_slug: string | null;
    event_slug: string | null;
    question: string | null;
    outcome: string | null;
    avg_price: number | null;
    current_price: number | null;
    current_value: number | null;
    cash_pnl: number | null;
    percent_pnl: number | null;
    size: number | null;
    redeemable: boolean | null;
    position: number;
}

export interface TraderProfileRecord extends BaseRecord {
    featureType: 'wallet_profile';
    wallet: string;
    pseudonym: string | null;
    display_name: string | null;
    bio: string | null;
    verified: boolean | null;
    taker_tier_name: string | null;
    weighted_volume: number | null;
    created_at: string | null;
}

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    question: string | null;
    condition_id: string | null;
    slug: string | null;
    last_trade_price: number | null;
    volume: number | null;
    wallet: string | null;
    data: Record<string, unknown>;
}

export type DatasetRecord =
    | MarketSearchRecord
    | MarketDetailsRecord
    | MarketTradeRecord
    | WalletActivityRecord
    | WalletPositionRecord
    | TraderProfileRecord
    | UrlScrapeRecord;

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
}

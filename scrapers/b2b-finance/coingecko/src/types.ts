export type FeatureType =
    | 'top_coins'
    | 'coin_search'
    | 'coin_details'
    | 'trending'
    | 'exchanges'
    | 'scrape_by_url';

export type WebhookFormat = 'json' | 'slack';

export interface ActorInput {
    enableTopCoins?: boolean;
    vsCurrency?: string;
    topCoinsLimit?: number;
    topCoinsOrder?: 'market_cap_desc' | 'market_cap_asc' | 'volume_desc' | 'volume_asc' | 'id_asc' | 'id_desc';
    topCoinsCategory?: string;
    topCoinsFetchFullDetails?: boolean;

    enableCoinSearch?: boolean;
    searchQueries?: string[];
    coinSearchMaxResults?: number;
    coinSearchFetchFullDetails?: boolean;

    enableCoinDetails?: boolean;
    coinIds?: string[];
    coinUrls?: string[];

    enableTrending?: boolean;

    enableExchanges?: boolean;
    exchangesLimit?: number;

    enableScrapeByUrl?: boolean;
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

export interface TopCoinsRecord extends BaseRecord {
    featureType: 'top_coins';
    coin_id: string | null;
    symbol: string | null;
    name: string | null;
    image: string | null;
    current_price: number | null;
    market_cap: number | null;
    market_cap_rank: number | null;
    fully_diluted_valuation: number | null;
    total_volume: number | null;
    high_24h: number | null;
    low_24h: number | null;
    price_change_24h: number | null;
    price_change_percentage_24h: number | null;
    market_cap_change_24h: number | null;
    market_cap_change_percentage_24h: number | null;
    circulating_supply: number | null;
    total_supply: number | null;
    max_supply: number | null;
    ath: number | null;
    ath_change_percentage: number | null;
    ath_date: string | null;
    atl: number | null;
    atl_change_percentage: number | null;
    atl_date: string | null;
    last_updated: string | null;
    vs_currency: string | null;
    position: number;
    detailsFetched: boolean;
    description: string | null;
    categories: string[];
    homepage: string | null;
    genesis_date: string | null;
    sentiment_votes_up_percentage: number | null;
    sentiment_votes_down_percentage: number | null;
}

export interface CoinSearchRecord extends BaseRecord {
    featureType: 'coin_search';
    coin_id: string | null;
    symbol: string | null;
    name: string | null;
    market_cap_rank: number | null;
    image: string | null;
    current_price: number | null;
    market_cap: number | null;
    price_change_percentage_24h: number | null;
    vs_currency: string | null;
    position: number;
    detailsFetched: boolean;
    description: string | null;
    categories: string[];
    homepage: string | null;
}

export interface CoinDetailsRecord extends BaseRecord {
    featureType: 'coin_details';
    coin_id: string | null;
    symbol: string | null;
    name: string | null;
    image: string | null;
    description: string | null;
    categories: string[];
    homepage: string | null;
    genesis_date: string | null;
    hashing_algorithm: string | null;
    current_price: number | null;
    market_cap: number | null;
    market_cap_rank: number | null;
    total_volume: number | null;
    high_24h: number | null;
    low_24h: number | null;
    price_change_24h: number | null;
    price_change_percentage_24h: number | null;
    ath: number | null;
    ath_change_percentage: number | null;
    ath_date: string | null;
    atl: number | null;
    atl_change_percentage: number | null;
    atl_date: string | null;
    circulating_supply: number | null;
    total_supply: number | null;
    max_supply: number | null;
    last_updated: string | null;
    vs_currency: string | null;
    sentiment_votes_up_percentage: number | null;
    sentiment_votes_down_percentage: number | null;
}

export interface TrendingRecord extends BaseRecord {
    featureType: 'trending';
    coin_id: string | null;
    symbol: string | null;
    name: string | null;
    market_cap_rank: number | null;
    image: string | null;
    current_price: number | null;
    price_change_percentage_24h: number | null;
    score: number | null;
    position: number;
}

export interface ExchangesRecord extends BaseRecord {
    featureType: 'exchanges';
    exchange_id: string | null;
    exchange_name: string | null;
    country: string | null;
    year_established: number | null;
    description: string | null;
    url: string;
    image: string | null;
    trust_score: number | null;
    trust_score_rank: number | null;
    trade_volume_24h_btc: number | null;
    position: number;
}

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    coin_id: string | null;
    exchange_id: string | null;
    name: string | null;
    symbol: string | null;
    current_price: number | null;
    market_cap: number | null;
    trust_score: number | null;
    data: Record<string, unknown>;
}

export type DatasetRecord =
    | TopCoinsRecord
    | CoinSearchRecord
    | CoinDetailsRecord
    | TrendingRecord
    | ExchangesRecord
    | UrlScrapeRecord;

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
}

export type FeatureType =
    | 'listing_search'
    | 'listing_details'
    | 'store_inventory'
    | 'seller_profile'
    | 'scrape_by_url'
    | 'price_changed';

export type WebhookFormat = 'json' | 'slack';

/** One saved watchlist entry from a previous run. */
export interface WatchlistEntry {
    adId: string;
    lastPrice?: number | null;
    lastTitle?: string | null;
}

export type SearchSort = 'relevance' | 'date' | 'price_asc' | 'price_desc';

export interface ActorInput {
    enableListingSearch?: boolean;
    enableListingDetails?: boolean;
    enableStoreInventory?: boolean;
    enableSellerProfile?: boolean;
    enableScrapeByUrl?: boolean;
    enablePriceHistory?: boolean;

    /** Saved watchlist rows: {"adId": "3261759281", "lastPrice": 59}. */
    watchlist?: WatchlistEntry[];
    /** Raw ad IDs — recheck against the current catalog with no baseline. */
    watchlistIds?: string[];

    searchKeywords?: string[];
    searchKeyword?: string;
    searchMaxResults?: number;
    searchCategoryId?: string;
    searchSort?: SearchSort;
    searchMinPrice?: number;
    searchMaxPrice?: number;
    searchDepartmentCode?: string;
    searchOwnerType?: '' | 'private' | 'pro';
    searchFetchFullDetails?: boolean;

    listingUrls?: string[];
    listingIds?: string[];

    storeUrls?: string[];
    storeMaxListings?: number;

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

/* ── Search card: fast fields; enriched in place when full details are on ── */

export interface ListingSearchRecord extends BaseRecord {
    featureType: 'listing_search';
    ad_id: string | null;
    ad_url: string | null;
    title: string | null;
    description: string | null;
    main_image_url: string | null;
    additional_image_urls: string[];
    image_count: number | null;
    status: string | null;

    /* ── Pricing & category ──────────────────────────────── */
    current_price: number | null;
    currency: string | null;
    category_id: string | null;
    category_name: string | null;
    ad_type: string | null;

    /* ── Timing ──────────────────────────────────────────── */
    first_publication_date: string | null;
    index_date: string | null;
    is_newly_listed: boolean | null;

    /* ── Location ────────────────────────────────────────── */
    location_city: string | null;
    location_zipcode: string | null;
    location_department: string | null;
    location_department_code: string | null;
    location_region: string | null;
    location_lat: number | null;
    location_lng: number | null;

    /* ── Seller info ─────────────────────────────────────── */
    seller_name: string | null;
    seller_id: string | null;
    seller_store_id: string | null;
    seller_type: string | null;
    seller_siren: string | null;
    seller_has_phone: boolean | null;

    /* ── Engagement & flags ──────────────────────────────── */
    favorites_count: number | null;
    is_promoted: boolean | null;
    is_urgent: boolean | null;
    is_shippable: boolean | null;
    shippable_total: number | null;
    search_total: number | null;
    total_pro: number | null;
    total_private: number | null;

    /* ── Enrichment ──────────────────────────────────────── */
    attributes: Record<string, string> | null;
    attribute_labels: Record<string, string> | null;
    position: number;
    detailsFetched: boolean;
}

export interface ListingDetailsRecord extends BaseRecord {
    featureType: 'listing_details';
    ad_id: string | null;
    ad_url: string | null;
    title: string | null;
    description: string | null;
    main_image_url: string | null;
    additional_image_urls: string[];
    image_count: number | null;
    status: string | null;

    current_price: number | null;
    currency: string | null;
    category_id: string | null;
    category_name: string | null;
    ad_type: string | null;

    first_publication_date: string | null;
    index_date: string | null;
    is_newly_listed: boolean | null;

    location_city: string | null;
    location_zipcode: string | null;
    location_department: string | null;
    location_department_code: string | null;
    location_region: string | null;
    location_lat: number | null;
    location_lng: number | null;

    seller_name: string | null;
    seller_id: string | null;
    seller_store_id: string | null;
    seller_type: string | null;
    seller_siren: string | null;
    seller_has_phone: boolean | null;

    favorites_count: number | null;
    is_promoted: boolean | null;
    is_urgent: boolean | null;
    is_shippable: boolean | null;

    attributes: Record<string, string> | null;
    attribute_labels: Record<string, string> | null;
    url: string;
}

export interface StoreInventoryRecord extends BaseRecord {
    featureType: 'store_inventory';
    store_name: string | null;
    ad_id: string | null;
    ad_url: string | null;
    title: string | null;
    main_image_url: string | null;
    additional_image_urls: string[];
    image_count: number | null;
    status: string | null;
    current_price: number | null;
    currency: string | null;
    category_id: string | null;
    category_name: string | null;
    location_city: string | null;
    location_zipcode: string | null;
    first_publication_date: string | null;
    position: number;
}

export interface SellerProfileRecord extends BaseRecord {
    featureType: 'seller_profile';
    store_name: string | null;
    store_slogan: string | null;
    store_description: string | null;
    store_address: string | null;
    store_city: string | null;
    store_zipcode: string | null;
    store_opening_hours: string | null;
    store_website: string | null;
    store_logo_url: string | null;
    store_rating: number | null;
    store_rating_count: number | null;
    store_active_since: string | null;
    store_activity_sector: string | null;
    store_ads_total: number | null;
    seller_id: string | null;
    seller_name: string | null;
    seller_type: string | null;
    seller_siren: string | null;
}

export interface PriceChangedRecord extends BaseRecord {
    featureType: 'price_changed';
    ad_id: string | null;
    ad_url: string | null;
    title: string | null;
    current_price: number | null;
    currency: string | null;
    previous_price: number | null;
    price_change: number | null;
    price_change_percent: number | null;
    status: string | null;
    category_name: string | null;
    location_city: string | null;
    seller_name: string | null;
    seller_type: string | null;
    first_publication_date: string | null;
    /** True when the ad is no longer live on the platform. */
    is_delisted: boolean;
}

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    ad_id: string | null;
    title: string | null;
    current_price: number | null;
    currency: string | null;
    category_name: string | null;
    location_city: string | null;
    seller_name: string | null;
    seller_type: string | null;
    first_publication_date: string | null;
    data: Record<string, unknown>;
}

export type DatasetRecord =
    | ListingSearchRecord
    | ListingDetailsRecord
    | StoreInventoryRecord
    | SellerProfileRecord
    | UrlScrapeRecord
    | PriceChangedRecord;

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
}

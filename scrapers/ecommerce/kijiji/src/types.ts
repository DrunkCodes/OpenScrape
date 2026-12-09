export type FeatureType =
    | 'listing_search'
    | 'listing_details'
    | 'closet_listings'
    | 'seller_profile'
    | 'sold_history'
    | 'scrape_by_url';

export type ItemStatus = 'available' | 'sold' | 'not_for_sale' | 'deleted' | 'reserved' | null;

export type WebhookFormat = 'json' | 'slack';

/**
 * One search task = one keyword scoped to an optional location and category.
 * Mirrors the search-task list UI of the Google Maps actor in this
 * collection: add a row per keyword + place combination.
 */
export interface SearchTask {
    keyword: string;
    location?: string;
    category?: string;
    maxResults?: number;
}

export interface ActorInput {
    /** Single-market platform (Canada only) — region is accepted for forward-compat. */
    country?: string;

    enableListingSearch?: boolean;
    enableListingDetails?: boolean;
    enableClosetListings?: boolean;
    enableSellerProfile?: boolean;
    enableSoldHistory?: boolean;
    enableScrapeByUrl?: boolean;

    searchKeywords?: string[];
    searchKeyword?: string;
    /** Structured search tasks (keyword + optional location/category each). */
    searchTasks?: SearchTask[];
    searchMaxResults?: number;
    /** Free-text or numeric category selections resolved via the category taxonomy. */
    searchCategories?: string[];
    /** Free-text or numeric location selections resolved via the location taxonomy. */
    searchLocations?: string[];
    /** Alert mode: sort newest-first; every row is tagged with freshness (never filtered). */
    newlyListedOnly?: boolean;
    /** Freshness window in days used to set is_newly_listed (default 7). */
    searchMaxAgeDays?: number;
    searchSort?: 'relevance' | 'newest' | 'price_low_to_high' | 'price_high_to_low';
    searchMinPrice?: number;
    searchMaxPrice?: number;
    searchPriceType?: 'fixed' | 'contact' | 'give_away' | 'swap_trade';
    // Legacy boolean inputs (searchSoldByOwner / searchSoldByDealer /
    // searchWithImage) are accepted and ignored — owner/dealer/photo
    // completeness is emitted as tags (is_private_seller / has_image) on
    // every row instead of being filtered at the source.
    searchFetchFullDetails?: boolean;

    listingUrls?: string[];
    listingIds?: string[];

    /** Seller identity on this platform is a numeric seller/poster id. */
    sellerUsernames?: string[];
    sellerMaxListings?: number;
    soldMaxItems?: number;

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
    item_id: string | null;
    item_url: string;
    title: string | null;
    description: string | null;
    main_image_url: string | null;
    additional_image_urls: string[];
    status: ItemStatus;

    /* ── Pricing ─────────────────────────────────────────── */
    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    discount_percentage: number | null;
    price_drop_amount: number | null;
    price_type: string | null;
    free_shipping: boolean | null;
    accepts_offers: boolean | null;

    /* ── Product details ─────────────────────────────────── */
    brand: string | null;
    size: string | null;
    condition: string | null;
    category: string | null;
    category_id: string | null;
    category_path: string | null;
    department: string | null;
    subcategory: string | null;
    color: string | null;
    style_tags: string[];
    material: string | null;

    /* ── Timing ──────────────────────────────────────────── */
    created_at: string | null;
    updated_at: string | null;
    scraped_at: string;

    /* ── Engagement ──────────────────────────────────────── */
    likes_count: number | null;
    views_count: number | null;
    comments_count: number | null;
    is_sold: boolean;
    is_price_dropped: boolean | null;
    is_newly_listed: boolean | null;

    /* ── Seller info ─────────────────────────────────────── */
    seller_username: string | null;
    seller_id: string | null;
    seller_verified: boolean | null;
    seller_location: string | null;

    /* ── Flags & completeness tags (tags, never row filters) ─ */
    is_featured: boolean | null;
    is_top_ad: boolean | null;
    /** True when the listing has at least one photo. */
    has_image: boolean | null;
    /** True for private (FSBO) sellers — tagged, never filtered. */
    is_private_seller: boolean | null;

    /* ── Position & metadata ─────────────────────────────── */
    position: number;
    detailsFetched: boolean;

    /* ── Freshness tags (alert mode adds these) ──────────── */
    posted_age_days: number | null;
}

export interface ListingDetailsRecord extends BaseRecord {
    featureType: 'listing_details';
    item_id: string | null;
    item_url: string;
    title: string | null;
    description: string | null;
    main_image_url: string | null;
    additional_image_urls: string[];
    status: ItemStatus;

    /* ── Pricing ─────────────────────────────────────────── */
    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    discount_percentage: number | null;
    price_drop_amount: number | null;
    price_type: string | null;

    /* ── Product details ─────────────────────────────────── */
    brand: string | null;
    size: string | null;
    condition: string | null;
    category: string | null;
    category_id: string | null;
    category_path: string | null;
    department: string | null;
    subcategory: string | null;
    color: string | null;
    style_tags: string[];
    material: string | null;
    item_specifics: Record<string, string[]> | null;

    /* ── Timing ──────────────────────────────────────────── */
    created_at: string | null;
    updated_at: string | null;
    end_date: string | null;

    /* ── Engagement ──────────────────────────────────────── */
    likes_count: number | null;
    views_count: number | null;
    is_sold: boolean;
    image_count: number | null;

    /* ── Seller info ─────────────────────────────────────── */
    seller_username: string | null;
    seller_id: string | null;
    seller_verified: boolean | null;
    seller_type: string | null;
    seller_location: string | null;

    /* ── Flags ───────────────────────────────────────────── */
    is_featured: boolean | null;
    is_top_ad: boolean | null;
    is_highlight: boolean | null;
    has_video: boolean | null;
    /** True for private (FSBO) sellers, false for dealers; null when unknown. */
    is_private_seller: boolean | null;
}

export interface ClosetListingsRecord extends BaseRecord {
    featureType: 'closet_listings';
    seller_username: string;
    seller_id: string | null;
    item_id: string | null;
    item_url: string;
    title: string | null;
    main_image_url: string | null;
    additional_image_urls: string[];
    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    price_type: string | null;
    brand: string | null;
    size: string | null;
    condition: string | null;
    category: string | null;
    category_id: string | null;
    category_path: string | null;
    location: string | null;
    status: ItemStatus;
    created_at: string | null;
    is_sold: boolean;
    position: number;
}

export interface SellerProfileRecord extends BaseRecord {
    featureType: 'seller_profile';
    seller_username: string;
    seller_id: string | null;
    display_name: string | null;
    seller_type: string | null;
    total_listings: number | null;
    profile_url: string | null;
    avatar_url: string | null;
    is_verified: boolean | null;
    reply_rate: string | null;
    responsiveness: string | null;
    member_since: string | null;
    rating: number | null;
    total_reviews: number | null;
    location: string | null;
}

export interface SoldHistoryRecord extends BaseRecord {
    featureType: 'sold_history';
    seller_username: string;
    seller_id: string | null;
    item_id: string | null;
    item_url: string;
    title: string | null;
    main_image_url: string | null;
    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    price_type: string | null;
    brand: string | null;
    size: string | null;
    condition: string | null;
    category: string | null;
    category_id: string | null;
    category_path: string | null;
    status: string | null;
    created_at: string | null;
    sold_at: string | null;
    position: number;
}

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    item_id: string | null;
    item_url: string | null;
    title: string | null;
    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    brand: string | null;
    size: string | null;
    location: string | null;
    seller_username: string | null;
    seller_id: string | null;
    is_sold: boolean;
}

export type DatasetRecord =
    | ListingSearchRecord
    | ListingDetailsRecord
    | ClosetListingsRecord
    | SellerProfileRecord
    | SoldHistoryRecord
    | UrlScrapeRecord;

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
}

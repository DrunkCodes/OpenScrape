export type FeatureType =
    | 'listing_search'
    | 'listing_details'
    | 'closet_listings'
    | 'seller_profile'
    | 'sold_history'
    | 'scrape_by_url';

export type ItemStatus = 'available' | 'sold' | 'reserved' | 'not_for_sale' | 'deleted' | null;

export type WebhookFormat = 'json' | 'slack';

export interface ActorInput {
    enableListingSearch?: boolean;
    enableListingDetails?: boolean;
    enableSellerListings?: boolean;
    enableSellerProfile?: boolean;
    enableSoldHistory?: boolean;
    enableScrapeByUrl?: boolean;

    searchKeywords?: string[];
    searchKeyword?: string;
    searchMaxResults?: number;
    searchSort?: 'relevance' | 'newest' | 'price_low_to_high' | 'price_high_to_low' | 'distance';
    searchCategory?: string;
    searchCondition?: string;
    searchMinPrice?: number;
    searchMaxPrice?: number;
    searchRadius?: string;
    /** Target area for Listing Search — a 5-digit US ZIP code. */
    searchLocation?: string;
    searchFetchFullDetails?: boolean;

    listingUrls?: string[];
    listingIds?: string[];

    sellerIds?: string[];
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
    item_url: string | null;
    title: string | null;
    description: string | null;
    main_image_url: string | null;
    additional_image_urls: string[];
    status: ItemStatus;
    slug: string | null;

    /* ── Pricing ─────────────────────────────────────────── */
    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    discount_percentage: number | null;
    price_drop_amount: number | null;
    is_firm_price: boolean | null;
    shipping_cost: number | null;
    shipping_available: boolean | null;
    shipping_options: string[] | null;
    local_pickup_available: boolean | null;
    accepts_offers: boolean | null;

    /* ── Product details ─────────────────────────────────── */
    brand: string | null;
    size: string | null;
    condition: string | null;
    condition_text: string | null;
    category: string | null;
    department: string | null;
    subcategory: string | null;
    color: string | null;
    style_tags: string[];
    material: string | null;
    item_specifics: Record<string, string> | null;
    quantity: number | null;

    /* ── Local marketplace context ───────────────────────── */
    local_area: string | null;
    distance_miles: number | null;
    distance_unit: string | null;

    /* ── Timing ──────────────────────────────────────────── */
    created_at: string | null;
    updated_at: string | null;
    scraped_at: string;

    /* ── Engagement ──────────────────────────────────────── */
    likes_count: number | null;
    views_count: number | null;
    is_sold: boolean;
    badges: string[];

    /* ── Seller info ─────────────────────────────────────── */
    seller_id: string | null;
    seller_username: string | null;
    seller_display_name: string | null;
    seller_verified: boolean | null;
    seller_location: string | null;

    /* ── Position & metadata ────────────────────────────── */
    position: number;
    detailsFetched: boolean;
}

export interface ListingDetailsRecord extends BaseRecord {
    featureType: 'listing_details';
    item_id: string | null;
    item_url: string | null;
    title: string | null;
    description: string | null;
    main_image_url: string | null;
    additional_image_urls: string[];
    status: ItemStatus;
    slug: string | null;

    /* ── Pricing ─────────────────────────────────────────── */
    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    discount_percentage: number | null;
    price_drop_amount: number | null;
    is_firm_price: boolean | null;
    shipping_cost: number | null;
    shipping_available: boolean | null;
    shipping_options: string[] | null;
    local_pickup_available: boolean | null;

    /* ── Product details ─────────────────────────────────── */
    brand: string | null;
    size: string | null;
    condition: string | null;
    condition_text: string | null;
    category: string | null;
    category_id: string | null;
    department: string | null;
    subcategory: string | null;
    color: string | null;
    style_tags: string[];
    material: string | null;
    item_specifics: Record<string, string> | null;
    quantity: number | null;
    sku: string | null;

    /* ── Local marketplace context ───────────────────────── */
    local_area: string | null;
    distance_miles: number | null;
    distance_unit: string | null;

    /* ── Timing ──────────────────────────────────────────── */
    created_at: string | null;
    updated_at: string | null;
    sold_at: string | null;
    time_since_listed: string | null;
    is_newly_listed: boolean | null;

    /* ── Engagement ──────────────────────────────────────── */
    likes_count: number | null;
    views_count: number | null;
    is_sold: boolean;
    badges: string[];

    /* ── Availability flags ──────────────────────────────── */
    is_stale: boolean | null;
    is_removed: boolean | null;
    is_archived: boolean | null;
    is_unlisted: boolean | null;

    /* ── Seller info ─────────────────────────────────────── */
    seller_id: string | null;
    seller_username: string | null;
    seller_display_name: string | null;
    seller_verified: boolean | null;
    seller_location: string | null;

    detailsFetched: boolean;
}

export interface SellerListingsRecord extends BaseRecord {
    featureType: 'closet_listings';
    seller_id: string;
    item_id: string | null;
    item_url: string | null;
    title: string | null;
    description: string | null;
    main_image_url: string | null;
    additional_image_urls: string[];
    status: ItemStatus;

    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    discount_percentage: number | null;
    is_firm_price: boolean | null;

    brand: string | null;
    size: string | null;
    condition: string | null;
    condition_text: string | null;
    color: string | null;
    category: string | null;
    department: string | null;
    material: string | null;
    item_specifics: Record<string, string> | null;

    views_count: number | null;
    local_area: string | null;
    distance_miles: number | null;
    created_at: string | null;
    is_sold: boolean;
    position: number;
}

export interface SellerProfileRecord extends BaseRecord {
    featureType: 'seller_profile';
    seller_id: string;
    seller_username: string | null;
    display_name: string | null;
    full_name: string | null;
    bio: string | null;
    followers: number | null;
    following: number | null;
    total_listings: number | null;
    total_sales: number | null;
    total_likes: number | null;
    rating: number | null;
    avatar_url: string | null;
    city: string | null;
    state: string | null;
    seller_location: string | null;
    is_verified: boolean | null;
    last_active: string | null;
    member_since: string | null;
    inventory_has_more: boolean | null;
}

export interface SoldHistoryRecord extends BaseRecord {
    featureType: 'sold_history';
    seller_id: string | null;
    item_id: string | null;
    item_url: string | null;
    title: string | null;
    description: string | null;
    main_image_url: string | null;
    additional_image_urls: string[];
    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    discount_percentage: number | null;
    brand: string | null;
    size: string | null;
    condition: string | null;
    condition_text: string | null;
    color: string | null;
    category: string | null;
    views_count: number | null;
    local_area: string | null;
    created_at: string | null;
    sold_at: string | null;
    is_sold: boolean;
    position: number;
}

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    item_id: string | null;
    item_url: string | null;
    title: string | null;
    description: string | null;
    main_image_url: string | null;
    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    condition: string | null;
    brand: string | null;
    size: string | null;
    local_area: string | null;
    seller_id: string | null;
    seller_username: string | null;
    views_count: number | null;
    position: number;
    data: Record<string, unknown>;
}

export type DatasetRecord =
    | ListingSearchRecord
    | ListingDetailsRecord
    | SellerListingsRecord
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

export type FeatureType =
    | 'listing_search'
    | 'listing_details'
    | 'seller_listings'
    | 'seller_profile'
    | 'sold_history'
    | 'scrape_by_url';

export type ItemStatus = 'available' | 'sold' | 'not_for_sale' | 'deleted' | 'reserved' | null;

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
    searchSort?: 'newest' | 'most-active' | 'lowest_ask' | 'highest_bid' | 'deadstock_sold';
    searchBrand?: string;
    searchSize?: string;
    searchMinPrice?: number;
    searchMaxPrice?: number;
    searchFetchFullDetails?: boolean;

    productIds?: string[];
    productUrls?: string[];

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
    slug: string | null;

    /* ── Pricing ─────────────────────────────────────────── */
    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    discount_percentage: number | null;
    price_drop_amount: number | null;

    /* ── Product details ─────────────────────────────────── */
    brand: string | null;
    brand_id: string | null;
    size: string | null;
    condition: string | null;
    category: string | null;
    department: string | null;
    subcategory: string | null;
    color: string | null;
    colors: string[];
    style_tags: string[];
    material: string | null;
    productCategory: string | null;
    traits: string[];
    gender: string | null;
    releaseDate: string | null;
    manufacturingDate: string | null;

    /* ── Market data ──────────────────────────────────────── */
    last_sale_price: number | null;
    last_sale_date: string | null;
    sales_last_72_hours: number | null;
    highest_bid: number | null;
    lowest_ask: number | null;
    bids_count: number | null;
    asks_count: number | null;

    /* ── Timing ──────────────────────────────────────────── */
    created_at: string | null;
    updated_at: string | null;
    scraped_at: string;

    /* ── Engagement ──────────────────────────────────────── */
    likes_count: number | null;
    is_sold: boolean;

    /* ── Seller info (abbreviated from search) ───────────── */
    seller_username: string | null;
    seller_id: string | null;
    seller_display_name: string | null;
    seller_avatar_url: string | null;
    seller_rating: number | null;
    seller_items_sold: number | null;
    seller_location: string | null;
    seller_verified: boolean | null;
    seller_last_active: string | null;

    /* ── Size chart ──────────────────────────────────────── */
    sizeChart: unknown[] | null;

    /* ── Position & metadata ────────────────────────────── */
    position: number;
    detailsFetched: boolean;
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
    slug: string | null;

    /* ── Pricing ─────────────────────────────────────────── */
    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    discount_percentage: number | null;
    price_drop_amount: number | null;

    /* ── Product details ─────────────────────────────────── */
    brand: string | null;
    brand_id: string | null;
    size: string | null;
    condition: string | null;
    category: string | null;
    department: string | null;
    subcategory: string | null;
    color: string | null;
    colors: string[];
    style_tags: string[];
    material: string | null;
    productCategory: string | null;
    traits: string[];
    gender: string | null;
    releaseDate: string | null;
    manufacturingDate: string | null;

    /* ── Market data ──────────────────────────────────────── */
    last_sale_price: number | null;
    last_sale_date: string | null;
    sales_last_72_hours: number | null;
    highest_bid: number | null;
    lowest_ask: number | null;
    bids_count: number | null;
    asks_count: number | null;

    /* ── Timing ──────────────────────────────────────────── */
    created_at: string | null;
    updated_at: string | null;
    sold_at: string | null;
    time_since_listed: string | null;
    is_newly_listed: boolean | null;

    /* ── Engagement ──────────────────────────────────────── */
    likes_count: number | null;
    is_sold: boolean;

    /* ── Seller info (full) ──────────────────────────────── */
    seller_username: string | null;
    seller_id: string | null;
    seller_display_name: string | null;
    seller_avatar_url: string | null;
    seller_location: string | null;
    seller_rating: number | null;
    seller_items_sold: number | null;
    seller_response_rate: number | null;
    seller_verified: boolean | null;
    seller_last_active: string | null;

    /* ── Size chart ──────────────────────────────────────── */
    sizeChart: unknown[] | null;

    /* ── Additional flags ────────────────────────────────── */
    is_vintage: boolean | null;
    is_authentic: boolean | null;
    is_promoted: boolean | null;
    accepts_offers: boolean | null;
    hashtags: string[];
    related_listings: string[];
}

export interface SellerListingsRecord extends BaseRecord {
    featureType: 'seller_listings';
    seller_username: string;
    item_id: string | null;
    item_url: string;
    title: string | null;
    description: string | null;
    main_image_url: string | null;
    additional_image_urls: string[];
    status: ItemStatus;

    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    discount_percentage: number | null;

    brand: string | null;
    size: string | null;
    condition: string | null;
    color: string | null;
    category: string | null;
    department: string | null;

    likes_count: number | null;
    created_at: string | null;
    is_sold: boolean;
    position: number;
}

export interface SellerProfileRecord extends BaseRecord {
    featureType: 'seller_profile';
    seller_username: string;
    seller_id: string | null;
    display_name: string | null;
    full_name: string | null;
    bio: string | null;
    followers: number | null;
    following: number | null;
    total_sales: number | null;
    total_listings: number | null;
    total_likes: number | null;
    total_earnings: number | null;
    rating: number | null;
    avatar_url: string | null;
    city: string | null;
    state: string | null;
    is_verified: boolean | null;
    last_active: string | null;
    member_since: string | null;
    top_categories?: string[];
}

export interface SoldHistoryRecord extends BaseRecord {
    featureType: 'sold_history';
    seller_username: string;
    item_id: string | null;
    item_url: string;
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
    color: string | null;
    likes_count: number | null;
    created_at: string | null;
    sold_at: string | null;
    position: number;
    category?: string | null;
    last_sale_price?: number | null;
    sales_last_72_hours?: number | null;
    average_90_days?: number | null;
}

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    item_id: string | null;
    title: string | null;
    current_price: number | null;
    original_price: number | null;
    brand: string | null;
    size: string | null;
    likes_count: number | null;
    seller_username: string | null;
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

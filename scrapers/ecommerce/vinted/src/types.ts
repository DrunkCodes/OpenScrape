export type FeatureType =
    | 'listing_search'
    | 'listing_details'
    | 'closet_listings'
    | 'seller_profile'
    | 'sold_history'
    | 'scrape_by_url';

export type ItemStatus = 'available' | 'sold' | 'reserved' | 'hidden' | 'deleted' | 'not_for_sale' | null;

export type WebhookFormat = 'json' | 'slack';

export type SearchSort = 'relevance' | 'newest' | 'price_low_to_high' | 'price_high_to_low';

export type SearchCondition =
    | 'new_with_tags'
    | 'new_without_tags'
    | 'very_good'
    | 'good'
    | 'satisfactory';

export interface ActorInput {
    country?: string;

    enableListingSearch?: boolean;
    enableListingDetails?: boolean;
    enableClosetListings?: boolean;
    enableSellerProfile?: boolean;
    enableSoldHistory?: boolean;
    enableScrapeByUrl?: boolean;

    searchKeywords?: string[];
    searchKeyword?: string;
    searchMaxResults?: number;
    searchSort?: SearchSort;
    searchBrand?: string;
    searchCondition?: SearchCondition;
    searchMinPrice?: number;
    searchMaxPrice?: number;
    searchFetchFullDetails?: boolean;

    listingUrls?: string[];
    listingIds?: string[];

    sellerUsernames?: string[];
    sellerMaxListings?: number;

    soldItemUrls?: string[];
    soldItemIds?: string[];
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
    total_price: number | null;
    service_fee: number | null;
    buyer_protection_included: boolean | null;

    /* ── Product details ─────────────────────────────────── */
    brand: string | null;
    brand_id: string | null;
    size: string | null;
    condition: string | null;
    category: string | null;
    department: string | null;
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
    is_sold: boolean;
    is_reserved: boolean | null;
    is_promoted: boolean | null;

    /* ── Seller info (abbreviated from search) ───────────── */
    seller_username: string | null;
    seller_id: string | null;
    seller_display_name: string | null;
    seller_avatar_url: string | null;
    seller_rating: number | null;
    seller_review_count: number | null;
    seller_items_sold: number | null;
    seller_items_listed: number | null;
    seller_location: string | null;
    seller_verified: boolean | null;
    seller_last_active: string | null;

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

    /* ── Pricing ─────────────────────────────────────────── */
    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    discount_percentage: number | null;
    price_drop_amount: number | null;
    total_price: number | null;
    service_fee: number | null;
    buyer_protection_included: boolean | null;
    accepts_offers: boolean | null;

    /* ── Product details ─────────────────────────────────── */
    brand: string | null;
    brand_id: string | null;
    size: string | null;
    condition: string | null;
    category: string | null;
    department: string | null;
    color: string | null;
    style_tags: string[];
    material: string | null;
    item_specifics: Record<string, string> | null;

    /* ── Timing ──────────────────────────────────────────── */
    created_at: string | null;
    updated_at: string | null;
    scraped_at: string;

    /* ── Engagement ──────────────────────────────────────── */
    likes_count: number | null;
    views_count: number | null;
    is_sold: boolean;
    is_reserved: boolean | null;
    is_promoted: boolean | null;

    /* ── Seller info (full) ──────────────────────────────── */
    seller_username: string | null;
    seller_id: string | null;
    seller_display_name: string | null;
    seller_avatar_url: string | null;
    seller_location: string | null;
    seller_rating: number | null;
    seller_review_count: number | null;
    seller_items_sold: number | null;
    seller_items_listed: number | null;
    seller_verified: boolean | null;
    seller_last_active: string | null;

    /* ── Shipping & location ─────────────────────────────── */
    item_location: string | null;
    ships_from: string | null;
    ships_to: string | null;

    /* ── Additional flags ────────────────────────────────── */
    is_authentic: boolean | null;
    hashtags: string[];
    detailsFetched: boolean;
}

export interface ClosetListingsRecord extends BaseRecord {
    featureType: 'closet_listings';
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
    total_price: number | null;
    service_fee: number | null;

    brand: string | null;
    size: string | null;
    condition: string | null;
    color: string | null;
    category: string | null;
    department: string | null;

    likes_count: number | null;
    views_count: number | null;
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
    rating: number | null;
    review_count: number | null;
    avatar_url: string | null;
    location: string | null;
    city: string | null;
    country: string | null;
    is_verified: boolean | null;
    is_business: boolean | null;
    last_active: string | null;
    member_since: string | null;
}

export interface SoldHistoryRecord extends BaseRecord {
    featureType: 'sold_history';
    item_id: string | null;
    item_url: string;
    title: string | null;
    description: string | null;
    main_image_url: string | null;
    additional_image_urls: string[];
    status: ItemStatus;
    is_sold: boolean;
    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    discount_percentage: number | null;
    total_price: number | null;
    brand: string | null;
    size: string | null;
    condition: string | null;
    color: string | null;
    material: string | null;
    likes_count: number | null;
    created_at: string | null;
    sold_at: string | null;
    seller_username: string | null;
    seller_id: string | null;
    position: number;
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

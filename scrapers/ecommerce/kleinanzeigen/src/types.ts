export type FeatureType =
    | 'listing_search'
    | 'listing_details'
    | 'closet_listings'
    | 'seller_profile'
    | 'sold_history'
    | 'scrape_by_url';

export type ItemStatus = 'available' | 'sold' | 'not_for_sale' | 'deleted' | 'reserved' | null;

export type WebhookFormat = 'json' | 'slack';

export interface ActorInput {
    enableListingSearch?: boolean;
    enableListingDetails?: boolean;
    enableClosetListings?: boolean;
    enableSellerProfile?: boolean;
    enableSoldHistory?: boolean;
    enableScrapeByUrl?: boolean;

    searchKeywords?: string[];
    searchKeyword?: string;
    searchMaxResults?: number;
    searchSort?: 'relevance' | 'newest' | 'price_low_to_high' | 'price_high_to_low';
    searchCategory?: string;
    searchSize?: string;
    searchCondition?: 'new_with_tags' | 'new' | 'like_new' | 'ok' | 'alright' | '';
    searchMinPrice?: number;
    searchMaxPrice?: number;
    /**
     * Opt-in lead tagging: when on, rows carry is_buy_now / is_wanted flags.
     * Every discovered listing still goes to the dataset — results are never
     * filtered, so runtime per 1,000 listings stays predictable.
     */
    searchLeadDetails?: boolean;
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
    shipping_cost: number | null;
    shipping_discount: string | null;
    free_shipping: boolean | null;
    accepts_offers: boolean | null;
    /** Lead tag: fixed buy-now price available ("Direkt kaufen"). */
    is_buy_now: boolean | null;
    /** Lead tag: "Gesucht" wanted ad — a buyer seeking offers. */
    is_wanted: boolean | null;

    /* ── Product details ─────────────────────────────────── */
    brand: string | null;
    size: string | null;
    condition: string | null;
    category: string | null;
    department: string | null;
    subcategory: string | null;
    color: string | null;
    style_tags: string[];
    pattern: string | null;
    material: string | null;

    /* ── Timing ──────────────────────────────────────────── */
    created_at: string | null;
    updated_at: string | null;
    scraped_at: string;

    /* ── Engagement ──────────────────────────────────────── */
    likes_count: number | null;
    shares_count: number | null;
    comments_count: number | null;
    is_sold: boolean;
    number_of_offers: number | null;

    /* ── Seller info (abbreviated from search) ───────────── */
    seller_username: string | null;
    seller_id: string | null;
    seller_display_name: string | null;
    seller_avatar_url: string | null;
    seller_rating: number | null;
    seller_love_notes_count: number | null;
    seller_items_sold: number | null;
    seller_closet_size: number | null;
    seller_location: string | null;
    seller_verified: boolean | null;
    seller_last_active: string | null;

    /* ── Additional flags ────────────────────────────────── */
    is_nwt: boolean | null;
    is_nwot: boolean | null;
    is_handmade: boolean | null;
    is_vintage: boolean | null;
    is_promoted: boolean | null;
    bundle_discount: string | null;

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
    shipping_cost: number | null;
    shipping_discount: string | null;
    free_shipping: boolean | null;
    lowest_offer_accepted: number | null;
    /** Lead tag: fixed buy-now price available. */
    is_buy_now: boolean | null;
    /** Lead tag: "Gesucht" wanted ad. */
    is_wanted: boolean | null;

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
    pattern: string | null;
    material: string | null;
    item_specifics: Record<string, string> | null;
    quantity_available: number | null;

    /* ── Timing ──────────────────────────────────────────── */
    created_at: string | null;
    updated_at: string | null;
    sold_at: string | null;
    last_price_drop_at: string | null;
    time_since_listed: string | null;
    is_newly_listed: boolean | null;

    /* ── Engagement ──────────────────────────────────────── */
    likes_count: number | null;
    shares_count: number | null;
    comments_count: number | null;
    is_sold: boolean;
    number_of_offers: number | null;

    /* ── Seller info (full) ──────────────────────────────── */
    seller_username: string | null;
    seller_id: string | null;
    seller_display_name: string | null;
    seller_avatar_url: string | null;
    seller_location: string | null;
    seller_rating: number | null;
    seller_love_notes_count: number | null;
    seller_items_sold: number | null;
    seller_closet_size: number | null;
    seller_response_rate: number | null;
    seller_verified: boolean | null;
    seller_last_active: string | null;
    seller_bundle_discount_percentage: string | null;

    /* ── Shipping & location ─────────────────────────────── */
    item_location: string | null;
    ships_from: string | null;
    ships_to: string | null;
    local_pickup_available: boolean | null;

    /* ── Additional flags ────────────────────────────────── */
    is_nwt: boolean | null;
    is_nwot: boolean | null;
    is_handmade: boolean | null;
    is_vintage: boolean | null;
    is_authentic: boolean | null;
    is_promoted: boolean | null;
    accepts_offers: boolean | null;
    bundle_discount: string | null;
    hashtags: string[];
    related_listings: string[];
    party_name: string | null;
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
    free_shipping: boolean | null;
    /** Lead tag: fixed buy-now price available. */
    is_buy_now: boolean | null;
    /** Lead tag: "Gesucht" wanted ad. */
    is_wanted: boolean | null;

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
    love_notes_count: number | null;
    avatar_url: string | null;
    city: string | null;
    state: string | null;
    is_verified: boolean | null;
    last_active: string | null;
    member_since: string | null;
    shoe_size: string | null;
    dress_size: string | null;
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
    /** Lead tag: fixed buy-now price available. */
    is_buy_now: boolean | null;
    /** Lead tag: "Gesucht" wanted ad. */
    is_wanted: boolean | null;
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
    brand: string | null;
    size: string | null;
    likes_count: number | null;
    seller_username: string | null;
    is_buy_now: boolean | null;
    is_wanted: boolean | null;
    position: number;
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

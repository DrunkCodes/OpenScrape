export type MercariCountryCode = 'US' | 'JP';

export type WebhookFormat = 'json' | 'slack';

export type FeatureType =
    | 'listing_search'
    | 'listing_details'
    | 'closet_listings'
    | 'seller_profile'
    | 'sold_history'
    | 'scrape_by_url';

export type ItemStatus = 'on_sale' | 'sold' | 'trading' | 'deleted' | 'reserved' | 'unknown';

export type ItemCondition = 'new' | 'like_new' | 'good' | 'fair' | 'poor' | 'unknown';

export interface ProxyConfigurationInput {
    proxyUrls?: string[];
}

export interface ActorInput {
    country?: string;

    // Feature toggles
    enableListingSearch?: boolean;
    enableListingDetails?: boolean;
    enableClosetListings?: boolean;
    enableSellerProfile?: boolean;
    enableSoldHistory?: boolean;
    enableScrapeByUrl?: boolean;

    // Search parameters
    searchKeywords?: string[];
    searchKeyword?: string;
    searchMaxResults?: number;
    searchSort?: 'relevance' | 'created_time' | 'price_asc' | 'price_desc' | 'likes_desc';
    searchCategory?: string;
    searchCategoryId?: string;
    searchMinPrice?: number;
    searchMaxPrice?: number;
    searchItemCondition?: string[];
    searchStatus?: string[];
    searchShippingPayer?: string[];
    searchBrand?: string;
    searchColor?: string;
    searchSize?: string;
    searchFetchFullDetails?: boolean;

    // Item details
    itemIds?: string[];
    itemUrls?: string[];

    // Seller parameters
    sellerIds?: string[];
    sellerUsernames?: string[];
    sellerMaxListings?: number;
    soldMaxItems?: number;

    // URL scraping
    scrapeUrls?: string[];
    scrapeMaxPages?: number;

    // Run limits
    maxItems?: number;

    // Output options
    includeDescription?: boolean;
    includeShippingDetails?: boolean;
    includeSellerDetails?: boolean;

    // Webhook
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;

    // Platform proxy configuration
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export interface RunScraperResult {
    spendingLimitReached: boolean;
    totalPushed: number;
    paywall?: RunSummaryPaywall;
    paywallLimited?: boolean;
    paywallBlocked?: boolean;
}

export interface RunSummaryPaywall {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
}

/* ------------------------------------------------------------------ */
/*  Base record with common fields                                     */
/* ------------------------------------------------------------------ */

export interface BaseRecord {
    featureType: FeatureType;
    country: MercariCountryCode;
    scrapedAt: string;
    url: string;
}

/* ------------------------------------------------------------------ */
/*  Item record — unified structure for all item data                  */
/* ------------------------------------------------------------------ */

export interface ItemRecord extends BaseRecord {
    // Core identification
    item_id: string | null;
    title: string | null;
    description: string | null;
    main_image_url: string | null;
    additional_image_urls: string[];
    status: ItemStatus;
    slug: string | null;

    // Pricing
    current_price: number | null;
    currency: string | null;
    original_price: number | null;
    discount_percentage: number | null;
    shipping_cost: number | null;
    shipping_payer: string | null;
    free_shipping: boolean | null;
    accepts_offers: boolean | null;
    lowest_offer_accepted: number | null;
    price_is_negotiable: boolean | null;

    // Product details
    brand: string | null;
    brand_id: string | null;
    size: string | null;
    condition: ItemCondition;
    condition_description: string | null;
    category: string | null;
    category_id: string | null;
    subcategory: string | null;
    category_path: string[];
    color: string | null;
    material: string | null;
    style_tags: string[];
    hashtags: string[];
    gender: string | null;
    item_specifics: Record<string, string>;

    // Timing
    created_at: string | null;
    updated_at: string | null;
    sold_at: string | null;
    time_since_listed: string | null;
    is_newly_listed: boolean | null;

    // Engagement
    likes_count: number | null;
    comments_count: number | null;
    views_count: number | null;
    is_promoted: boolean | null;
    is_featured: boolean | null;
    is_sold: boolean;
    number_of_offers: number | null;

    // Seller
    seller_username: string | null;
    seller_id: string | null;
    seller_display_name: string | null;
    seller_avatar_url: string | null;
    seller_location: string | null;
    seller_rating: number | null;
    seller_ratings_count: number | null;
    seller_items_sold: number | null;
    seller_items_listed: number | null;
    seller_response_rate: number | null;
    seller_verified: boolean | null;
    seller_last_active: string | null;
    seller_join_date: string | null;

    // Shipping
    item_location: string | null;
    ships_from: string | null;
    ships_to: string[];
    local_pickup_available: boolean | null;
    shipping_method: string | null;

    // Additional
    quantity_available: number | null;
    is_handmade: boolean | null;
    is_vintage: boolean | null;
    is_authentic: boolean | null;
    related_items: string[];
    smart_pricing_enabled: boolean | null;

    // Metadata
    position: number | null;
    details_fetched: boolean;
}

/* ------------------------------------------------------------------ */
/*  Seller profile record                                              */
/* ------------------------------------------------------------------ */

export interface SellerProfileRecord extends BaseRecord {
    featureType: 'seller_profile';
    seller_id: string;
    seller_username: string | null;
    seller_display_name: string | null;
    seller_avatar_url: string | null;
    seller_description: string | null;
    seller_rating: number | null;
    seller_ratings_count: number | null;
    seller_items_sold: number | null;
    seller_items_listed: number | null;
    seller_followers: number | null;
    seller_following: number | null;
    seller_join_date: string | null;
    seller_last_active: string | null;
    seller_verified: boolean | null;
    seller_location: string | null;
    seller_response_rate: number | null;
    seller_response_time: string | null;
}

/* ------------------------------------------------------------------ */
/*  URL scrape record                                                  */
/* ------------------------------------------------------------------ */

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    item_id: string | null;
    title: string | null;
    current_price: number | null;
    data: Record<string, unknown>;
}

/* ------------------------------------------------------------------ */
/*  Dataset record union                                               */
/* ------------------------------------------------------------------ */

export type DatasetRecord =
    | ItemRecord
    | SellerProfileRecord
    | UrlScrapeRecord;

/* ------------------------------------------------------------------ */
/*  Run context                                                        */
/* ------------------------------------------------------------------ */

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
}

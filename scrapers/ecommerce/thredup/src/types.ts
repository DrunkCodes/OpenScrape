export type FeatureType =
    | 'listing_search'
    | 'listing_details'
    | 'closet_listings'
    | 'seller_profile'
    | 'sold_history'
    | 'scrape_by_url';

export type ItemStatus = 'available' | 'sold' | 'not_for_sale' | 'deleted' | 'reserved' | null;

export type WebhookFormat = 'json' | 'slack';

export type SearchSort = 'relevance' | 'newest_first' | 'price_low_high' | 'price_high_low' | 'marked_down_at_desc' | 'recommended';

export type BrandTier = 'luxe' | 'standard';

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
    searchDepartment?: string;
    searchBrand?: string;
    searchCondition?: string;
    searchMinPrice?: number;
    searchMaxPrice?: number;
    searchListedWithinDays?: number;
    searchFetchFullDetails?: boolean;

    /** Grading labels — these tag rows and never remove them from the output. */
    labelLuxuryBrands?: boolean;
    labelMinDiscountPercent?: number;

    listingUrls?: string[];
    listingIds?: string[];

    /** Global cap on records written for the whole run (0 / unset = safety ceiling only). */
    maxItems?: number;

    /** Seller shop ids (numeric) — this marketplace has no closet handles. */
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

export interface KeywordPool {
    keyword: string;
    /** Listings matching the keyword plus any active narrowing filters. */
    available: number;
    /** Listings in the luxury group (present only while luxury tagging is on). */
    luxuryAvailable?: number;
}

/** Metrics Listing Search reports as it learns them (partial patches). */
export interface SearchMetrics {
    projectedRecords: number;
    keywordPools: KeywordPool[];
    labelsActive: string[];
    luxuryTagged: number;
    luxuryShare: number | null;
    discountTargets: number;
}

export interface RunActorResult {
    totalPushed: number;
    spendingLimitReached: boolean;
    paywall: PaywallInfo;
    /** Records this run can yield, known before collecting (keyword availability). */
    projectedRecords: number | null;
    /** Per-keyword availability with the active narrowing filters. */
    keywordPools: KeywordPool[];
    /** Which narrowing controls were active, if any. */
    narrowingActive: string[];
    /** Which grading labels were active, if any. */
    labelsActive: string[];
    /** Search rows tagged as the luxury tier this run. */
    luxuryTagged: number;
    /** Share of collected search rows that were luxury-tagged (0–1). */
    luxuryShare: number | null;
    /** Search rows tagged as meeting the discount target. */
    discountTargets: number;
}

export interface BaseRecord {
    featureType: FeatureType;
    scrapedAt: string;
    url: string;
}

/* ── Shared listing core (portable across the thrift actor suite) ───────── */

interface ListingCore {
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
    category: string | null;
    department: string | null;
    color: string | null;
    style_tags: string[];
    material: string | null;
    likes_count: number | null;
    is_sold: boolean;
    seller_username: string | null;
    seller_id: string | null;
    detailsFetched: boolean;
}

export interface ListingSearchRecord extends BaseRecord, ListingCore {
    featureType: 'listing_search';
    slug: string | null;

    /* ── Pricing ─────────────────────────────────────────── */
    retail_price: number | null;
    savings_amount: number | null;
    on_sale: boolean | null;
    shipping_cost: number | null;
    free_shipping: boolean | null;

    /* ── Product details ─────────────────────────────────── */
    brand_id: string | null;
    category_tags: string[];
    department_tags: string[];
    colors: string[];
    size_scale: string | null;
    quality_code: string | null;
    quality_type: string | null;
    condition_description: string | null;

    /* ── Availability ────────────────────────────────────── */
    availability: string | null;
    supplier_id: string | null;
    warehouse_id: string | null;
    ships_from: string | null;
    merchandising_department: string | null;
    gender: string | null;

    /* ── Seller (marketplace shops) ──────────────────────── */
    seller_type: string | null;
    seller_on_vacation: boolean | null;
    seller_covered_shipping: boolean | null;
    seller_shipping_cost: number | null;

    /* ── Filled in place when "Enrich with full listing details" is on ── */
    size_detailed: string | null;
    fabric: string | null;
    care_instructions: string | null;
    features: string[];
    pattern: string | null;
    measurements: Record<string, string | number | null> | null;
    measurements_display: string | null;
    mpn: string | null;
    mpn_title: string | null;
    item_specifics: Record<string, string> | null;

    /* ── Grading labels (null = not labeled this run) ────── */
    brand_tier: BrandTier | null;
    is_luxury_brand: boolean | null;
    meets_discount_target: boolean | null;

    /* ── Flags & metadata ───────────────────────────────── */
    is_nwt: boolean | null;
    photo_count: number;
    position: number;
    search_keyword: string | null;
    total_results_available: number | null;
}

export interface ListingDetailsRecord extends BaseRecord, ListingCore {
    featureType: 'listing_details';
    slug: string | null;

    retail_price: number | null;
    savings_amount: number | null;
    on_sale: boolean | null;
    shipping_cost: number | null;
    free_shipping: boolean | null;

    brand_id: string | null;
    category_tags: string[];
    department_tags: string[];
    colors: string[];
    size_scale: string | null;
    size_detailed: string | null;
    quality_code: string | null;
    quality_type: string | null;
    condition_description: string | null;

    availability: string | null;
    supplier_id: string | null;
    warehouse_id: string | null;
    ships_from: string | null;
    merchandising_department: string | null;
    gender: string | null;

    seller_type: string | null;
    seller_on_vacation: boolean | null;
    seller_covered_shipping: boolean | null;
    seller_shipping_cost: number | null;

    /* ── Detail-only enrichment ──────────────────────────── */
    fabric: string | null;
    care_instructions: string | null;
    features: string[];
    pattern: string | null;
    measurements: Record<string, string | number | null> | null;
    measurements_display: string | null;
    mpn: string | null;
    mpn_title: string | null;
    item_specifics: Record<string, string> | null;

    is_nwt: boolean | null;
    photo_count: number;
    time_since_listed: string | null;
    is_newly_listed: boolean | null;
}

export interface ClosetListingsRecord extends BaseRecord, ListingCore {
    featureType: 'closet_listings';
    seller_shop_id: string;
    shop_total_listings: number | null;
    brand_id: string | null;
    retail_price: number | null;
    on_sale: boolean | null;
    quality_code: string | null;
    quality_type: string | null;
    position: number;
}

export interface SellerProfileRecord extends BaseRecord {
    featureType: 'seller_profile';
    seller_id: string;
    seller_type: string | null;
    shop_total_listings: number | null;
    shop_total_sold: number | null;
    average_rating: number | null;
    ratings_count: number | null;
    covered_shipping: boolean | null;
    on_vacation: boolean | null;
    is_marketplace_shop: boolean;
}

export interface SoldHistoryRecord extends BaseRecord, ListingCore {
    featureType: 'sold_history';
    seller_shop_id: string;
    shop_total_sold: number | null;
    brand_id: string | null;
    retail_price: number | null;
    sold_price: number | null;
    discount_from_retail_percentage: number | null;
    quality_code: string | null;
    quality_type: string | null;
    condition_description: string | null;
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
    additional_image_urls: string[];
    status: ItemStatus;
    current_price: number | null;
    original_price: number | null;
    retail_price: number | null;
    discount_percentage: number | null;
    brand: string | null;
    size: string | null;
    condition: string | null;
    likes_count: number | null;
    seller_id: string | null;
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

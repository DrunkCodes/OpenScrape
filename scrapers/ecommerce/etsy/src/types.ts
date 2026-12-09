export type FeatureType = 'listing_search' | 'listing_details' | 'seller_listings' | 'seller_profile' | 'sold_history' | 'scrape_by_url';
export type WebhookFormat = 'json' | 'slack';
export interface ActorInput {
    country?: string;
    enableListingSearch?: boolean;
    enableListingDetails?: boolean;
    enableSellerListings?: boolean;
    enableSellerProfile?: boolean;
    enableSoldHistory?: boolean;
    enableScrapeByUrl?: boolean;
    searchKeywords?: string[];
    searchMaxResults?: number;
    searchSort?: 'relevance' | 'newest' | 'price_low_to_high' | 'price_high_to_low';
    searchMinPrice?: number;
    searchMaxPrice?: number;
    searchVintageOnly?: boolean;
    searchFetchFullDetails?: boolean;
    etsyApiKey?: string;
    listingUrls?: string[];
    listingIds?: string[];
    sellerShopNames?: string[];
    sellerMaxListings?: number;
    soldMaxItems?: number;
    scrapeUrls?: string[];
    scrapeMaxResults?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: Record<string, unknown>;
}
export interface BaseRecord {
    featureType: FeatureType;
    recordType: 'listing' | 'shop';
    scrapedAt: string;
    url: string;
    detailsFetched: boolean;
}
export interface ListingRecord extends BaseRecord {
    recordType: 'listing';
    item_id: string;
    item_url: string;
    title: string | null;
    description: string | null;
    main_image_url: string | null;
    additional_image_urls: string[];
    current_price: number | null;
    original_price: number | null;
    currency: string | null;
    discount_percentage: number | null;
    status: 'available' | 'sold' | 'unavailable' | null;
    free_shipping: boolean | null;
    seller_shop_name: string | null;
    seller_id: string | null;
    seller_url: string | null;
    rating: number | null;
    review_count: number | null;
    category: string | null;
    materials: string[];
    position: number;
    search_keyword: string | null;
    sold_at: string | null;
}
export interface ShopRecord extends BaseRecord {
    recordType: 'shop';
    seller_shop_name: string;
    seller_id: string | null;
    display_name: string | null;
    description: string | null;
    location: string | null;
    avatar_url: string | null;
    rating: number | null;
    review_count: number | null;
    total_sales: number | null;
    total_listings: number | null;
    admirers: number | null;
    member_since: string | null;
}
export type DatasetRecord = ListingRecord | ShopRecord;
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
    featureCounts: Partial<Record<FeatureType, number>>;
    failedTasks: number;
}
export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    canContinue: () => Promise<boolean>;
    remaining: () => Promise<number>;
    log: { info: (msg: string) => void; warning: (msg: string) => void; error: (msg: string) => void };
}
export interface CatalogPage { listings: ListingRecord[]; hasMore: boolean }
export interface EtsyCollector {
    warmUp(): Promise<void>;
    close(): Promise<void>;
    searchListings(keyword: string, input: ActorInput, page: number): Promise<CatalogPage>;
    shopListings(shop: string, input: ActorInput, page: number, sold?: boolean): Promise<CatalogPage>;
    shopProfile(shop: string, input: ActorInput): Promise<ShopRecord>;
    listingDetails(url: string, input: ActorInput): Promise<ListingRecord>;
}

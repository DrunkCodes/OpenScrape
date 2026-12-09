export type WebhookFormat = 'json' | 'slack';

export type FeatureType =
    | 'listing_search'
    | 'listing_details'
    | 'closet_listings'
    | 'seller_profile'
    | 'sold_comps'
    | 'scrape_by_url';

export type ListingType = 'auction' | 'buy_it_now' | 'auction_bin' | 'stock' | 'unknown';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    // Feature toggles
    enableListingSearch?: boolean;
    enableListingDetails?: boolean;
    enableClosetListings?: boolean;
    enableSellerProfile?: boolean;
    enableSoldComps?: boolean;
    enableScrapeByUrl?: boolean;

    // Search options
    searchKeywords?: string[];
    searchKeyword?: string;
    searchMaxResults?: number;
    searchSort?: 'relevance' | 'newest' | 'ending-soonest' | 'price-low' | 'price-high' | 'most-bids';
    searchBrand?: string;
    searchSize?: string;
    searchCondition?: string;
    searchMinPrice?: number;
    searchMaxPrice?: number;
    searchBuyNowOnly?: boolean;
    /** When true, fetch full product details for every search hit (merged into the same row). */
    searchFetchFullDetails?: boolean;

    // Listing details
    listingIds?: string[];

    // Closet / seller
    sellerIds?: string[];
    closetMaxListings?: number;
    closetCategories?: string[];

    // Sold comps
    soldKeywords?: string[];
    soldDaysBack?: number;
    soldMaxItems?: number;

    // Scrape by URL
    scrapeUrls?: string[];
    scrapeMaxPages?: number;

    // General
    proxyConfiguration?: ProxyConfigurationInput;

    // Delivery
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
}

export interface RunActorResult {
    spendingLimitReached: boolean;
    totalPushed: number;
}

export interface PaywallSummary {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
}

export interface RunSummary {
    features: string[];
    featureCounts: Record<string, number>;
    totalPushed: number;
    errors: string[];
    spendingLimitReached: boolean;
    paywall: PaywallSummary;
}

export interface RunContext {
    /** Returns false when the run must stop (spending limit or max items). */
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
}

// ─── Dataset records ─────────────────────────────────────────────

export interface ListingSearchRecord {
    featureType: 'listing_search';
    scrapedAt: string;
    url: string;
    listingId: string | null;
    title: string | null;
    shortDescription: string | null;
    fullDescription: string | null;
    price: number | null;
    originalPrice: number | null;
    currency: string;
    isOnSale: boolean | null;
    discountPercent: number | null;
    brand: string | null;
    size: string | null;
    condition: string | null;
    color: string | null;
    material: string | null;
    styleTags: string[];
    category: string | null;
    subCategory: string | null;
    categoryPath: string | null;
    itemSpecifics: Record<string, string> | null;
    imageUrl: string | null;
    imageUrls: string[];
    sellerName: string | null;
    sellerId: string | null;
    sellerRating: number | null;
    sellerLocation: string | null;
    sellerItemsCount: number | null;
    likes: number | null;
    views: number | null;
    bidCount: number | null;
    currentBid: number | null;
    startingBid: number | null;
    buyItNowPrice: number | null;
    listingType: ListingType;
    isEndingSoon: boolean;
    isNewlyListed: boolean;
    startTime: string | null;
    endTime: string | null;
    soldAt: string | null;
    isSold: boolean | null;
    shippingCost: number | null;
    freeShipping: boolean;
    shippingDiscounts: Record<string, unknown> | null;
    itemLocation: string | null;
    goodwillRegion: string | null;
    quantity: number | null;
    isLot: boolean;
    isFeatured: boolean;
    position: number;
    detailsFetched: boolean;
}

export type ListingDetailsRecord = Omit<ListingSearchRecord, 'featureType' | 'position'> & {
    featureType: 'listing_details';
    position?: number;
};

export type ClosetListingsRecord = Omit<ListingSearchRecord, 'featureType' | 'position'> & {
    featureType: 'closet_listings';
    position?: number;
};

export interface SellerProfileRecord {
    featureType: 'seller_profile';
    scrapedAt: string;
    url: string;
    sellerId: string;
    sellerName: string | null;
    displayName: string | null;
    bio: string | null;
    sellerRating: number | null;
    sellerRatingScale: string | null;
    sellerItemsCount: number | null;
    sellerLocation: string | null;
    openItemCount: number | null;
    goodwillRegion: string | null;
    data?: Record<string, unknown>;
}

export interface SoldCompsRecord {
    featureType: 'sold_comps';
    scrapedAt: string;
    url: string;
    listingId: string | null;
    title: string | null;
    shortDescription: string | null;
    price: number | null;
    currentBid: number | null;
    startingBid: number | null;
    currency: string;
    brand: string | null;
    size: string | null;
    condition: string | null;
    color: string | null;
    material: string | null;
    styleTags: string[];
    category: string | null;
    subCategory: string | null;
    categoryPath: string | null;
    imageUrl: string | null;
    bidCount: number | null;
    listingType: ListingType;
    startTime: string | null;
    endTime: string | null;
    soldAt: string | null;
    isSold: boolean;
    sellerName: string | null;
    sellerId: string | null;
    position: number;
    detailsFetched: boolean;
}

export interface UrlScrapeRecord {
    featureType: 'scrape_by_url';
    scrapedAt: string;
    url: string;
    pageType: string;
    listingId: string | null;
    title: string | null;
    price: number | null;
    data: Record<string, unknown>;
}

export type DatasetRecord =
    | ListingSearchRecord
    | ListingDetailsRecord
    | ClosetListingsRecord
    | SellerProfileRecord
    | SoldCompsRecord
    | UrlScrapeRecord;

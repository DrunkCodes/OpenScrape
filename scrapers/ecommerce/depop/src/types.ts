export type DepopCountryCode = 'US' | 'UK' | 'AU';

export type WebhookFormat = 'json' | 'slack';

export type FeatureType =
    | 'listing_search'
    | 'listing_details'
    | 'seller_profile'
    | 'scrape_by_url'
    | 'trending';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    country?: string;

    enableListingSearch?: boolean;
    enableListingDetails?: boolean;
    enableSellerProfile?: boolean;
    enableScrapeByUrl?: boolean;
    enableTrending?: boolean;

    searchKeywords?: string[];
    searchKeyword?: string;
    searchMaxResults?: number;
    searchSort?: 'relevance' | 'newest' | 'price-low' | 'price-high';
    searchBrand?: string;
    searchSize?: string;
    searchCondition?: string;
    searchMinPrice?: number;
    searchMaxPrice?: number;
    searchOnSale?: boolean;
    searchCategory?: string;
    /** When true, fetch full product details for every search hit. */
    searchFetchFullDetails?: boolean;
    /** @deprecated Use searchFetchFullDetails */
    enrichResults?: boolean;

    listingSlugs?: string[];
    listingUrls?: string[];

    sellerUsernames?: string[];

    scrapeUrls?: string[];
    scrapeMaxPages?: number;

    trendingCategory?: string;
    trendingMaxItems?: number;

    maxItems?: number;
    proxyConfiguration?: ProxyConfigurationInput;

    extractSellerContacts?: boolean;
    includeSoldHistory?: boolean;
    includeShippingDetails?: boolean;

    /** Optional: also POST each record to this URL (dataset still receives every row). */
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    headless?: boolean;
    outputFile?: string;
}

export interface PaywallSummary {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number;
}

export interface RunActorResult {
    spendingLimitReached: boolean;
    totalPushed: number;
    paywall?: PaywallSummary;
    blocked?: boolean;
}

export interface BaseRecord {
    featureType: FeatureType;
    country: DepopCountryCode;
    scrapedAt: string;
    url: string;
}

export interface ListingSearchRecord extends BaseRecord {
    featureType: 'listing_search';
    listingId: string | null;
    title: string | null;
    shortDescription: string | null;
    /** Populated when searchFetchFullDetails is on. */
    fullDescription: string | null;
    price: number | null;
    originalPrice: number | null;
    currency: string | null;
    isOnSale: boolean | null;
    discountPercent: number | null;
    brand: string | null;
    size: string | null;
    sizeType: string | null;
    condition: string | null;
    conditionNotes: string | null;
    color: string | null;
    material: string | null;
    pattern: string | null;
    measurements: Record<string, string> | null;
    category: string | null;
    subCategory: string | null;
    tags: string[] | null;
    imageUrl: string | null;
    imageUrls: string[] | null;
    sellerUsername: string | null;
    sellerRating: number | null;
    likes: number | null;
    saves: number | null;
    views: number | null;
    comments: number | null;
    postedAt: string | null;
    lastUpdated: string | null;
    shippingCost: number | null;
    handlingTime: string | null;
    shipping: {
        cost: number | null;
        methods: string[] | null;
        shipsFrom: string | null;
        shipsTo: string[] | null;
        estimatedDelivery: string | null;
        handlingTime: string | null;
        freeShippingOver: number | null;
        internationalShipping: boolean | null;
        returnPolicy: string | null;
    } | null;
    isAvailable: boolean | null;
    quantity: number | null;
    position: number;
    soldCount: number | null;
    /** True when this search row was hydrated with full product details. */
    detailsFetched: boolean;
}

export interface ListingDetailsRecord extends BaseRecord {
    featureType: 'listing_details';
    listingId: string | null;
    title: string | null;
    shortDescription: string | null;
    fullDescription: string | null;
    price: number | null;
    originalPrice: number | null;
    currency: string | null;
    isOnSale: boolean | null;
    discountPercent: number | null;
    brand: string | null;
    size: string | null;
    sizeType: string | null;
    condition: string | null;
    conditionNotes: string | null;
    color: string | null;
    material: string | null;
    pattern: string | null;
    measurements: Record<string, string> | null;
    category: string | null;
    subCategory: string | null;
    tags: string[] | null;
    imageUrls: string[];
    sellerUsername: string | null;
    sellerRating: number | null;
    likes: number | null;
    saves: number | null;
    views: number | null;
    comments: number | null;
    postedAt: string | null;
    lastUpdated: string | null;
    shipping: {
        cost: number | null;
        methods: string[] | null;
        shipsFrom: string | null;
        shipsTo: string[] | null;
        estimatedDelivery: string | null;
        handlingTime: string | null;
        freeShippingOver: number | null;
        internationalShipping: boolean | null;
        returnPolicy: string | null;
    } | null;
    isAvailable: boolean | null;
    quantity: number | null;
    soldCount: number | null;
    lastSold: string | null;
}

export interface SellerProfileRecord extends BaseRecord {
    featureType: 'seller_profile';
    sellerUsername: string;
    displayName: string | null;
    bio: string | null;
    joined: string | null;
    location: string | null;
    followers: number | null;
    following: number | null;
    totalLikes: number | null;
    totalSales: number | null;
    totalListings: number | null;
    soldCount: number | null;
    averageSalePrice: number | null;
    rating: number | null;
    reviewCount: number | null;
    responseRate: number | null;
    responseTime: string | null;
    isVerified: boolean | null;
    shopName: string | null;
    website: string | null;
    socialLinks: Record<string, string> | null;
    hasEmail: boolean | null;
    email: string | null;
    hasPhone: boolean | null;
    phone: string | null;
    contactMethods: string[] | null;
    fastResponder: boolean | null;
    data?: Record<string, unknown>;
}

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    listingId: string | null;
    title: string | null;
    price: number | null;
    data: Record<string, unknown>;
}

export interface TrendingRecord extends BaseRecord {
    featureType: 'trending';
    listingId: string | null;
    title: string | null;
    price: number | null;
    originalPrice: number | null;
    brand: string | null;
    size: string | null;
    condition: string | null;
    rank: number | null;
    imageUrl: string | null;
    imageUrls: string[] | null;
    category: string | null;
    likes: number | null;
    sellerUsername: string | null;
}

export type DatasetRecord =
    | ListingSearchRecord
    | ListingDetailsRecord
    | SellerProfileRecord
    | UrlScrapeRecord
    | TrendingRecord;

export interface RunContext {
    /** Returns false when the run must stop (spending limit or max items). */
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
}

/**
 * Shared actor types. Dataset rows are snake_cased to match the resale
 * data model; the dataset schema documents every field.
 */

export type FeatureType =
    | 'listing_search'
    | 'listing_details'
    | 'closet_listings'
    | 'seller_profile'
    | 'sold_comps'
    | 'scrape_by_url';

export type ListingSort = 'relevance' | 'newest' | 'price-low' | 'price-high' | 'heat';
export type Condition = '' | 'new_with_tags' | 'new_without_tags' | 'gently_used' | 'well_worn';
export type Department = '' | 'menswear' | 'womenswear';
export type Strata = '' | 'grails' | 'hype' | 'sartorial' | 'basic';
export type WebhookFormat = 'json' | 'slack';

export interface ActorInput {
    // Listing Search
    enableListingSearch?: boolean;
    searchKeywords?: string[];
    searchMaxResults?: number;
    searchDepartment?: Department;
    searchDesigner?: string;
    searchSize?: string;
    searchCondition?: Condition;
    searchMinPrice?: number;
    searchMaxPrice?: number;
    searchStrata?: Strata;
    searchSort?: ListingSort;
    searchSoldOnly?: boolean;
    searchFetchFullDetails?: boolean;
    // Listing Details
    enableListingDetails?: boolean;
    listingUrls?: string[];
    // Sellers
    enableClosetListings?: boolean;
    enableSellerProfile?: boolean;
    enableSoldComps?: boolean;
    sellerUsernames?: string[];
    sellerMaxListings?: number;
    soldMaxItems?: number;
    soldKeywords?: string[];
    // URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];
    scrapeMaxPages?: number;
    // Options & delivery
    includeRaw?: boolean;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: Record<string, unknown>;
}

export interface Measurement {
    name: string;
    value: string;
    unit?: string;
    numeric_value?: number;
}

export interface DesignerRef {
    id: number;
    name: string;
}

/** The full listing record — the shape of every dataset row. */
export interface GrailedRecord {
    featureType: FeatureType;
    scrapedAt: string;
    url: string | null;

    listingId: string | null;
    title: string | null;
    description: string | null;
    status: string | null;

    // Pricing
    price: number | null;
    originalPrice: number | null;
    discountPercent: number | null;
    priceDropped: boolean | null;
    /** Historical asking prices, oldest → newest (drop trail). */
    priceDrops: number[] | null;
    currency: string | null;
    shippingCost: number | null;
    shippingCostDetails: string | null;
    freeShipping: boolean | null;
    acceptsOffers: boolean | null;
    sellerShippingDiscounts: Record<string, unknown> | null;

    // Product
    brand: string | null;
    designers: DesignerRef[] | null;
    size: string | null;
    condition: string | null;
    category: string | null;
    subCategory: string | null;
    department: string | null;
    color: string | null;
    material: string | null;
    materialTags: string[] | null;
    styleTags: string[] | null;
    hashtags: string[] | null;
    tags: string[] | null;
    measurements: Measurement[] | null;
    measurementsText: string | null;
    itemSpecifics: Array<{ name: string; value: string }> | null;
    season: string | null;
    collection: string | null;
    authenticityStatus: string | null;
    marketTier: string | null;

    // Images
    imageUrl: string | null;
    imageUrls: string[] | null;

    // Seller
    sellerUsername: string | null;
    sellerId: number | null;
    sellerLocation: string | null;
    sellerCountry: string | null;
    sellerRating: number | null;
    sellerReviewsCount: number | null;
    sellerItemsSold: number | null;
    sellerItemsListed: number | null;
    sellerResponseRate: number | null;
    sellerVerified: boolean | null;

    // Engagement
    likes: number | null;
    comments: number | null;
    views: number | null;
    numberOfOffers: number | null;
    /** Demand/heat signal from the marketplace. */
    heatScore: number | null;
    isPromoted: boolean | null;

    // Status & timing
    isSold: boolean | null;
    /** Actual transaction price on sold rows (may differ from asking). */
    soldPrice: number | null;
    soldShippingPrice: number | null;
    postedAt: string | null;
    lastUpdated: string | null;
    bumpedAt: string | null;
    soldAt: string | null;
    timeSinceListed: string | null;
    isNewlyListed: boolean | null;

    // Flags
    isVintage: boolean | null;
    isRare: boolean | null;
    isLimited: boolean | null;
    isCollab: boolean | null;

    // Shipping & location
    shipsFrom: string | null;
    shipsTo: string[] | null;
    itemLocation: string | null;
    localPickupAvailable: boolean | null;
    internationalShipping: boolean | null;
    quantity: number | null;

    // Feature context
    position: number | null;
    rank: number | null;
    keyword: string | null;
    pageType: string | null;
    detailsFetched: boolean | null;

    // Seller-profile extras
    bio: string | null;
    displayName: string | null;
    sellerFeedback: Array<Record<string, unknown>> | null;

    // Optional extended block (only when includeRaw is on)
    data?: Record<string, unknown> | null;
}

/** Paywall summary exposed in the run OUTPUT object. */
export interface PaywallSummary {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
}

/** Fully-normalized input shape (post clamp/trim). */
export type NormalizedInput = ActorInput & {
    enableListingSearch: boolean;
    searchKeywords: string[];
    searchMaxResults: number;
    searchDesigner: string;
    searchSize: string;
    searchCondition: Condition;
    searchDepartment: Department;
    searchStrata: Strata;
    searchSort: ListingSort;
    searchSoldOnly: boolean;
    searchFetchFullDetails: boolean;
    enableListingDetails: boolean;
    listingUrls: string[];
    enableClosetListings: boolean;
    enableSellerProfile: boolean;
    enableSoldComps: boolean;
    sellerUsernames: string[];
    sellerMaxListings: number;
    soldMaxItems: number;
    soldKeywords: string[];
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    scrapeMaxPages: number;
    includeRaw: boolean;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
};

/** A single dataset row. */
export type DatasetRecord = GrailedRecord;

export interface RunActorResult {
    totalPushed: number;
    featureCounts: Record<string, number>;
    spendingLimitReached: boolean;
    paywall: PaywallSummary;
    /** Features that stopped early due to a sanitized, non-fatal issue. */
    featureErrors: string[];
}

export interface RunLogger {
    info: (msg: string) => void;
    warning: (msg: string) => void;
    error: (msg: string) => void;
}

export interface RunContext {
    /** Returns false when the run must stop (spending limit / max items). */
    pushData: (record: GrailedRecord, dedupeKey?: string) => Promise<boolean>;
    log: RunLogger;
    state: RunStateFacade;
}

/** Counter facade handed to features (kept minimal on purpose). */
export interface RunStateFacade {
    canContinue: (maxItems: number) => Promise<boolean>;
    getTotalPushed: () => Promise<number>;
    countFeature: (feature: string) => Promise<void>;
}

/** Computes a human-readable time-since-listed string, e.g. "3d 2h". */
export function computeTimeSinceListed(createdAt: string | null): string | null {
    if (!createdAt) return null;
    const created = new Date(createdAt);
    const now = new Date();
    const diffMs = now.getTime() - created.getTime();
    if (diffMs < 0) return null;

    const days = Math.floor(diffMs / 86_400_000);
    const hours = Math.floor((diffMs % 86_400_000) / 3_600_000);
    const minutes = Math.floor((diffMs % 3_600_000) / 60_000);

    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${minutes}m`;
    return `${minutes}m`;
}

/** True when the listing was created within the last N hours (default 24). */
export function isNewlyListed(createdAt: string | null, hours = 24): boolean {
    if (!createdAt) return false;
    const created = new Date(createdAt);
    const cutoff = new Date(Date.now() - hours * 3_600_000);
    return created > cutoff;
}

/** Shared types for the Tripadvisor Real-Time Data Actor. */

export type Category = 'restaurant' | 'hotel' | 'attraction';
export type FeatureType = 'listing' | 'place' | 'review';
export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ListingTaskInput {
    category?: string;
    location?: string;
    maxItems?: number;
}

export interface NormalizedListingTask {
    taskIndex: number;
    /** Human-readable label, e.g. "Restaurants | New York". */
    label: string;
    category: Category;
    /** Raw market value from the UI (city name, geo ID or full URL). */
    location: string;
    /** Resolved when the market was a known city or a numeric geo ID. */
    geoId: string | null;
    /** Set when the market is a full Tripadvisor listing URL. */
    listingUrl: string | null;
    /** Per-market cap (0 = fall back to the global cap). */
    maxItems: number;
}

export interface ActorInput {
    // Listing discovery
    enableListingDiscovery?: boolean;
    listingTasks?: ListingTaskInput[];
    maxPagesPerTask?: number;
    enrichListings?: boolean;

    // Place details
    enablePlaceDetails?: boolean;
    placeUrls?: string[];

    // Reviews
    enableReviews?: boolean;
    reviewUrls?: string[];
    maxReviewsPerPlace?: number;

    // Output & limits
    maxItems?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;

    // Connection
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface NormalizedInput {
    enableListingDiscovery: boolean;
    listingTasks: NormalizedListingTask[];
    maxPagesPerTask: number;
    enrichListings: boolean;

    enablePlaceDetails: boolean;
    placeUrls: string[];

    enableReviews: boolean;
    reviewUrls: string[];
    maxReviewsPerPlace: number;

    maxItems: number;
    /** Per-market cap (0 = unlimited). */
    maxPerTask: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface BusinessRecord {
    featureType: 'listing' | 'place';
    name: string | null;
    category: Category | null;
    url: string | null;
    telephone: string | null;
    email: string | null;
    emails: string[];
    website: string | null;
    websites: string[];
    address: string | null;
    city: string | null;
    region: string | null;
    postalCode: string | null;
    country: string | null;
    latitude: number | null;
    longitude: number | null;
    rating: number | null;
    reviewCount: number | null;
    priceRange: string | null;
    cuisine: string[];
    description: string | null;
    geoId: string | null;
    placeId: string | null;
    marketLabel: string | null;
    sourceUrl: string | null;
    scrapedAt: string;
}

export interface ReviewRecord {
    featureType: 'review';
    businessName: string | null;
    businessUrl: string;
    author: string | null;
    authorLocation: string | null;
    authorContributions: number | null;
    rating: number | null;
    title: string | null;
    text: string | null;
    date: string | null;
    tripType: string | null;
    helpfulVotes: number | null;
    sourceUrl: string | null;
    scrapedAt: string;
}

export type DatasetRecord = BusinessRecord | ReviewRecord;

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

/** Outer push callback: return `false` when the run should stop (e.g. spend limit). */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export interface RunContext {
    pushData: PushDataFn;
    log: RunLogger;
}

export interface PaywallSummary {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
    freeTierMaxUsersPerAccount: number | null;
}

export interface RunSummary {
    features: string[];
    markets: string[];
    recordsByType: Record<FeatureType, number>;
    totalRecords: number;
    errors: string[];
    /** Markets that finished without a single record. */
    marketsWithoutResults: string[];
    spendingLimitReached: boolean;
    /** True when the run stopped at its own time limit with partial results. */
    timeLimitReached: boolean;
    paywall: PaywallSummary;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

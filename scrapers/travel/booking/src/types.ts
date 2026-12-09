/** Shared types for the Booking Real-Time Data Actor. */

export type FeatureType = 'property' | 'destination';
export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ListingTaskInput {
    destination?: string;
    maxItems?: number;
}

export interface NormalizedListingTask {
    taskIndex: number;
    /** Human-readable label, e.g. "Lisbon, Portugal". */
    label: string;
    /** Raw market value from the UI (city/country name or a full link). */
    destination: string;
    /** What the destination resolves to. */
    scope: 'city' | 'country' | 'custom';
    /** Per-destination cap (0 = fall back to the global cap). */
    maxItems: number;
}

export interface ActorInput {
    // Property discovery
    enableListingDiscovery?: boolean;
    listingTasks?: ListingTaskInput[];
    minStarRating?: number;
    minReviewScore?: number;
    minReviewCount?: number;
    includeMarketBreakdown?: boolean;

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
    minStarRating: number | null;
    minReviewScore: number | null;
    minReviewCount: number | null;
    includeMarketBreakdown: boolean;

    maxItems: number;
    /** Per-destination cap (0 = unlimited). */
    maxPerTask: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

/** A single property (hotel, apartment, villa, …) discovered for a destination. */
export interface PropertyRecord {
    featureType: 'property';
    propertyId: number | string | null;
    name: string | null;
    url: string | null;
    description: string | null;
    image: string | null;
    propertyType: string | null;
    starRating: number | null;
    reviewScore: number | null;
    reviewCount: number | null;
    priceFrom: number | null;
    priceDisplay: string | null;
    currency: string | null;
    address: string | null;
    district: string | null;
    city: string | null;
    countryCode: string | null;
    latitude: number | null;
    longitude: number | null;
    isPreferred: boolean | null;
    reviewHighlight: ReviewHighlight | null;
    /** The input destination that produced this record. */
    searchDestination: string | null;
    /** The destination's own page link for this property. */
    sourceUrl: string | null;
    scrapedAt: string;
}

export interface ReviewHighlight {
    author: string | null;
    countryCode: string | null;
    score: number | null;
    text: string | null;
}

/** A nearby destination (city, region, landmark or airport) with inventory size. */
export interface DestinationRecord {
    featureType: 'destination';
    name: string | null;
    type: string | null;
    countryCode: string | null;
    url: string | null;
    hotelsCount: number | null;
    image: string | null;
    /** The input destination that produced this record. */
    searchDestination: string | null;
    scrapedAt: string;
}

export type DatasetRecord = PropertyRecord | DestinationRecord;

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
    destinations: string[];
    recordsByType: Record<FeatureType, number>;
    totalRecords: number;
    errors: string[];
    spendingLimitReached: boolean;
    /** Collection cycles attempted during the run (performance transparency). */
    collectionCycles: number;
    paywall: PaywallSummary;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

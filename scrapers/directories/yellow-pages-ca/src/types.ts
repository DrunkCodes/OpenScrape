export type WebhookFormat = 'json' | 'slack';

export type SearchSort = 'relevance' | 'rating' | 'reviews' | 'rating_reviews' | 'name' | 'distance';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface SearchTaskInput {
    what?: string;
    where?: string;
    maxResults?: number;
}

export interface ActorInput {
    // Search
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    maxResultsPerTask?: number;
    maxPagesPerTask?: number;
    searchSort?: SearchSort;

    // Listing Details
    enableListingDetails?: boolean;
    listingIds?: string[];
    listingUrls?: string[];

    // Scrape By URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Lead details
    enableLeadDetails?: boolean;

    // Reviews
    enableReviews?: boolean;
    maxReviewsPerBusiness?: number;

    // Global
    maxItems?: number;
    delayBetweenRequestsMs?: number;
    concurrency?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface NormalizedSearchTask {
    taskIndex: number;
    label: string;
    what: string;
    where: string;
    maxResults: number;
}

export interface NormalizedInput extends Omit<ActorInput, 'webhookUrl' | 'webhookFormat' | 'maxPagesPerTask'> {
    enableSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    maxResultsPerTask: number;
    maxPagesPerTask: number | null;
    searchSort: SearchSort;
    enableListingDetails: boolean;
    listingIds: string[];
    listingUrls: string[];
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    enableLeadDetails: boolean;
    enableReviews: boolean;
    maxReviewsPerBusiness: number;
    maxItems: number;
    delayBetweenRequestsMs: number;
    concurrency: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface OpeningHoursEntry {
    days: string[];
    opens: string | null;
    closes: string | null;
}

export interface GeoPoint {
    lat: number;
    lng: number;
}

export type FeatureType = 'search' | 'listing_details' | 'reviews' | 'scrape_by_url';

/** Fields every business-shaped row carries. */
export interface BusinessFields {
    /** Business name — required by the dataset schema on every row. */
    name: string;
    listingId: string | null;
    listingUrl: string | null;
    phone: string | null;
    phones: string[];
    website: string | null;
    emails: string[];
    socials: Record<string, string>;
    street: string | null;
    city: string | null;
    province: string | null;
    postalCode: string | null;
    location: string | null;
    geo: GeoPoint | null;
    rating: number | null;
    reviewCount: number | null;
    categories: string[];
    services: string[];
    specialties: string[];
    brandsCarried: string[];
    languages: string[];
    paymentAccepted: string[];
    openingHours: OpeningHoursEntry[];
    description: string | null;
    imageUrl: string | null;
    sponsored: boolean;
    hasWebsite: boolean;
    leadDetails: boolean;
    detailsFetched: boolean;
    scrapedAt: string;
}

export interface BusinessRecord extends BusinessFields {
    featureType: 'search';
    searchWhat: string;
    searchWhere: string;
    searchTaskIndex: number;
    searchTaskLabel: string;
    position: number;
    totalAvailable: number | null;
}

export interface ListingDetailsRecord extends BusinessFields {
    featureType: 'listing_details';
    requested: string;
    reviews: Array<{ rating: number | null; date: string | null; author: string | null; text: string | null }>;
    found: boolean;
}

export interface ReviewRecord {
    featureType: 'reviews';
    scrapedAt: string;
    /** Business name — required by the dataset schema on every row. */
    name: string;
    listingId: string | null;
    listingUrl: string | null;
    businessName: string | null;
    requested: string;
    reviewIndex: number | null;
    rating: number | null;
    date: string | null;
    author: string | null;
    text: string | null;
    found: boolean;
}

export interface UrlScrapeRecord extends BusinessFields {
    featureType: 'scrape_by_url';
    url: string;
    pageType: 'business' | 'search';
    data: Record<string, unknown>;
}

export type DatasetRecord = BusinessRecord | ListingDetailsRecord | ReviewRecord | UrlScrapeRecord;

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: RunLogger;
}

export interface PushOutcome {
    ok: boolean;
    reason?: 'spending-limit' | 'save-failed';
    /** Whether the row reached the dataset before the run had to stop. */
    saved?: boolean;
    /** Sanitized storage error detail (only for `save-failed`). */
    detail?: string;
}

export interface PaywallOutput {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
}

export interface RunSummary {
    totalPushed: number;
    tasksRequested: number;
    tasksCompleted: number;
    leadDetailsEnabled: boolean;
    errors: string[];
    spendingLimitReached: boolean;
    /** True when results could not be stored, so the run had to end early. */
    saveFailed: boolean;
    paywall: PaywallOutput;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

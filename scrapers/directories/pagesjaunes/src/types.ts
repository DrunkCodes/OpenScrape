export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface SearchTaskInput {
    activity?: string;
    location?: string;
    maxResults?: number;
}

export interface ActorInput {
    // Search
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    maxResultsPerTask?: number;
    searchSort?: 'relevance' | 'rating' | 'reviews' | 'distance';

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
    activity: string;
    location: string;
    maxResults: number;
}

export interface NormalizedInput extends Omit<ActorInput, 'webhookUrl' | 'webhookFormat'> {
    enableSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    maxResultsPerTask: number;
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

export type DatasetRecord = BusinessRecord | ListingDetailsRecord | ReviewRecord | UrlScrapeRecord;

export interface BusinessRecord {
    featureType: 'search';
    scrapedAt: string;
    name: string;
    proId: string | null;
    profileUrl: string | null;
    street: string | null;
    city: string | null;
    zipCode: string | null;
    location: string | null;
    imageUrl: string | null;
    rating: number | null;
    ratingSource: 'pagesjaunes' | 'google' | null;
    reviewCount: number | null;
    website: string | null;
    hasWebsite: boolean;
    searchActivity: string;
    searchLocation: string;
    searchTaskIndex: number;
    searchTaskLabel: string;
    position: number;
    leadDetails: boolean;
    phone: string | null;
    categories: string[];
    openingHours: Array<{ days: string[]; opens: string | null; closes: string | null }>;
    paymentAccepted: string[] | null;
    geo: { lat: number; lng: number } | null;
    description: string | null;
    siret: string | null;
    siren: string | null;
    legalForm: string | null;
    workforce: string | null;
    emails: string[];
    socials: Record<string, string>;
    detailsFetched: boolean;
}

export interface ListingDetailsRecord {
    featureType: 'listing_details';
    scrapedAt: string;
    requested: string;
    name: string;
    proId: string | null;
    profileUrl: string | null;
    phone: string | null;
    street: string | null;
    city: string | null;
    zipCode: string | null;
    rating: number | null;
    reviewCount: number | null;
    categories: string[];
    openingHours: Array<{ days: string[]; opens: string | null; closes: string | null }>;
    paymentAccepted: string[] | null;
    geo: { lat: number; lng: number } | null;
    description: string | null;
    website: string | null;
    siret: string | null;
    siren: string | null;
    legalForm: string | null;
    workforce: string | null;
    emails: string[];
    socials: Record<string, string>;
    reviews: Array<{ rating: number | null; date: string | null; author: string | null; text: string }>;
    found: boolean;
}

export interface ReviewRecord {
    featureType: 'reviews';
    scrapedAt: string;
    /** Business name — required by the dataset schema on every row. */
    name: string;
    proId: string | null;
    profileUrl: string | null;
    businessName: string | null;
    requested: string;
    reviewIndex: number | null;
    rating: number | null;
    date: string | null;
    author: string | null;
    text: string | null;
    found: boolean;
}

export interface UrlScrapeRecord {
    featureType: 'scrape_by_url';
    scrapedAt: string;
    url: string;
    pageType: 'listing' | 'profile';
    name: string | null;
    proId: string | null;
    phone: string | null;
    street: string | null;
    city: string | null;
    zipCode: string | null;
    rating: number | null;
    reviewCount: number | null;
    categories: string[];
    website: string | null;
    description: string | null;
    data: Record<string, unknown>;
}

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

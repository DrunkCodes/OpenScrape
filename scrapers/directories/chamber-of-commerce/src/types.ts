/**
 * Chamber of Commerce Real-Time Data — type definitions.
 *
 * The directory publishes a category + city catalog with business cards, and a
 * full business profile per listing. Rows are streamed one at a time; lead
 * details ENRICH a row in place and never filter it out.
 */

export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface SearchTaskInput {
    /** What the business does, e.g. "plumber", "chamber of commerce", "dentist". */
    keyword?: string;
    /** US city + state, e.g. "Los Angeles, CA" or "Austin, TX". */
    location?: string;
    /** Max businesses for this task. Falls back to maxResultsPerTask. */
    maxResults?: number;
}

export interface ActorInput {
    // Search
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    maxResultsPerTask?: number;
    maxPagesPerTask?: number;

    // Listing details
    enableListingDetails?: boolean;
    listingIds?: string[];
    listingUrls?: string[];

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Lead details (enrich in place)
    enableLeadDetails?: boolean;

    // Reviews
    enableReviews?: boolean;
    maxReviewsPerBusiness?: number;

    // Global
    maxItems?: number;
    concurrency?: number;
    delayBetweenRequestsMs?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface NormalizedSearchTask {
    taskIndex: number;
    label: string;
    keyword: string;
    location: string;
    maxResults: number;
}

export interface NormalizedInput extends Omit<ActorInput, 'webhookUrl' | 'webhookFormat'> {
    enableSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    maxResultsPerTask: number;
    maxPagesPerTask: number;
    enableListingDetails: boolean;
    listingIds: string[];
    listingUrls: string[];
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    enableLeadDetails: boolean;
    enableReviews: boolean;
    maxReviewsPerBusiness: number;
    maxItems: number;
    concurrency: number;
    delayBetweenRequestsMs: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface GeoPoint {
    lat: number;
    lng: number;
}

export interface OpeningHours {
    days: string[];
    opens: string | null;
    closes: string | null;
}

export type DatasetRecord = BusinessRecord | ListingDetailsRecord | ReviewRecord | UrlScrapeRecord;

/** One business row from search, scrape-by-url, or a listing detail. */
export interface BusinessRecord {
    featureType: 'search' | 'scrape_by_url';
    scrapedAt: string;
    /** Business name — required by the dataset schema on every row. */
    name: string;
    listingId: string | null;
    profileUrl: string | null;
    phone: string | null;
    website: string | null;
    email: string | null;
    emails: string[];
    street: string | null;
    city: string | null;
    state: string | null;
    zipCode: string | null;
    location: string | null;
    category: string | null;
    categories: string[];
    rating: number | null;
    reviewCount: number | null;
    employees: string | null;
    employeesMin: number | null;
    employeesMax: number | null;
    contactName: string | null;
    contactTitle: string | null;
    verified: boolean;
    hours: OpeningHours[];
    services: string[];
    paymentMethods: string[];
    socials: Record<string, string>;
    geo: GeoPoint | null;
    description: string | null;
    imageUrl: string | null;
    priceRange: string | null;
    searchKeyword: string | null;
    searchLocation: string | null;
    searchCategory: string | null;
    searchTaskIndex: number | null;
    searchTaskLabel: string | null;
    position: number | null;
    /** True when this row was enriched with full details. */
    detailsFetched: boolean;
    /** Source page for scrape-by-url rows. */
    sourceUrl: string | null;
}

export interface ListingDetailsRecord {
    featureType: 'listing_details';
    scrapedAt: string;
    requested: string;
    name: string;
    listingId: string | null;
    profileUrl: string | null;
    phone: string | null;
    website: string | null;
    email: string | null;
    emails: string[];
    street: string | null;
    city: string | null;
    state: string | null;
    zipCode: string | null;
    location: string | null;
    category: string | null;
    categories: string[];
    rating: number | null;
    reviewCount: number | null;
    employees: string | null;
    employeesMin: number | null;
    employeesMax: number | null;
    contactName: string | null;
    contactTitle: string | null;
    verified: boolean;
    hours: OpeningHours[];
    services: string[];
    paymentMethods: string[];
    socials: Record<string, string>;
    geo: GeoPoint | null;
    description: string | null;
    imageUrl: string | null;
    priceRange: string | null;
    found: boolean;
}

export interface ReviewRecord {
    featureType: 'reviews';
    scrapedAt: string;
    /** Business name — required by the dataset schema on every row. */
    name: string;
    businessName: string | null;
    listingId: string | null;
    profileUrl: string | null;
    requested: string;
    reviewIndex: number | null;
    rating: number | null;
    date: string | null;
    author: string | null;
    source: string | null;
    text: string | null;
    found: boolean;
}

export interface UrlScrapeRecord extends BusinessRecord {
    featureType: 'scrape_by_url';
    pageType: 'profile' | 'listing' | 'city';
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

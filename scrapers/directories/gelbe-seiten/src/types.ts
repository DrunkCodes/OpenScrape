/**
 * Gelbe Seiten Real-Time Data — type definitions.
 */

export interface KeywordTask {
    /** Free-text keyword, searched nationwide. */
    keyword: string;
    /** Max results for this task (defaults to the run limit). */
    maxResults?: number;
}

export interface CityTask {
    /** Directory category / branch, e.g. `steuerberater`, `zahnarzt`. */
    category: string;
    /** City, e.g. `berlin`, `münchen`. */
    city: string;
    /** Max results for this task (defaults to the run limit). */
    maxResults?: number;
}

export interface ActorInput {
    // Search configuration (two groups, each with its own toggle)
    enableCitySearch?: boolean;
    cityTasks?: CityTask[];
    enableKeywordSearch?: boolean;
    keywordTasks?: KeywordTask[];
    /** Legacy master switch — can only turn searching off. */
    enableSearch?: boolean;
    /** Legacy single-task convenience fields (used when cityTasks is empty). */
    category?: string;
    city?: string;

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Details & enrichment (master + individual toggles)
    enableEnrichment?: boolean;
    enableListingDetails?: boolean;
    enableLeadDetails?: boolean;
    enableReviews?: boolean;

    // General settings
    concurrency?: number;

    // Webhooks
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;

    // Proxy override (rarely needed; defaults to Apify RESIDENTIAL US)
    proxyConfiguration?: {
        useApifyProxy?: boolean;
        apifyProxyGroups?: string[];
        apifyProxyCountry?: string;
        apifyProxyPassword?: string;
    };
}

export type WebhookFormat = 'json' | 'slack';

/** Unified search task used internally by the runner. */
export interface SearchTask {
    mode: 'keyword' | 'city';
    /** Keyword (nationwide) or category (city search). */
    term: string;
    /** City for city-mode searches; empty for keyword mode. */
    city: string;
    /** Max results for this task (defaults to the run limit). */
    maxResults?: number;
}

/**
 * One row per business. Rows from a search carry the fields the results page
 * already shows; when listing details are enabled the same row is enriched
 * with the full listing (description, opening hours, payment, coordinates).
 */
export interface BusinessRecord {
    type: 'business';
    platform: 'gelbeseiten';
    featureType: 'search' | 'scrape_by_url';
    name: string;
    category?: string;
    branch?: string;
    description?: string;
    profileUrl: string;
    profileId?: string;
    phone?: string;
    fax?: string;
    email?: string;
    emails?: string[];
    website?: string;
    socials?: string[];
    instagram?: string;
    facebook?: string;
    linkedin?: string;
    twitter?: string;
    street?: string;
    city?: string;
    zipCode?: string;
    district?: string;
    location?: string;
    lat?: number;
    lng?: number;
    distanceKm?: string;
    openingHours?: string[];
    openingHoursToday?: string;
    paymentAccepted?: string;
    keywords?: string[];
    rating?: number;
    ratingSource?: string;
    reviewCount?: number;
    reviews?: ReviewItem[];
    logoUrl?: string;
    source?: string;
    /** True when full listing details were collected for this row. */
    detailsFetched?: boolean;
    /** True when lead enrichment (website → emails/socials) ran for this row. */
    leadDetails?: boolean;
    searchCity?: string;
    searchCategory?: string;
    searchKeyword?: string;
    searchMode?: string;
    searchTaskIndex?: number;
    searchTaskLabel?: string;
    scrapedAt: string;
}

export interface ReviewItem {
    date?: string;
    rating?: number;
    source?: string;
    author?: string;
    text?: string;
}

export type DatasetRecord = BusinessRecord & Record<string, unknown>;

export interface NormalizedSearchTask {
    mode: 'keyword' | 'city';
    term: string;
    city: string;
    maxResults?: number;
}

export interface NormalizedInput {
    enableSearch: boolean;
    enableKeywordSearch: boolean;
    keywordTasks: NormalizedSearchTask[];
    enableCitySearch: boolean;
    /** True only when the user explicitly switched the city group on. */
    citySearchExplicit: boolean;
    cityTasks: NormalizedSearchTask[];
    /** All enabled tasks, keyword-mode first. */
    searchTasks: NormalizedSearchTask[];
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    enableEnrichment: boolean;
    enableListingDetails: boolean;
    enableLeadDetails: boolean;
    enableReviews: boolean;
    maxItems: number;
    concurrency: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface RunLogger {
    info: (m: string) => void;
    warning: (m: string) => void;
    error: (m: string) => void;
}

export interface RunContext {
    /** Push one row (dataset + webhook). Returns false when collection must stop. */
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: RunLogger;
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
    totalPushed: number;
    durationMs: number;
    errors: string[];
    spendingLimitReached: boolean;
    paywall: PaywallSummary | null;
    /** User-facing notes (e.g. "run cap reached — 2 searches skipped"). */
    notes: string[];
}

/**
 * TrueLocal Real-Time Data — type definitions.
 */

export interface SearchTask {
    /** What to search for, e.g. "plumbers", "cafes". */
    keyword: string;
    /** Australian location, e.g. "Sydney, NSW" or "Bondi, NSW". */
    location: string;
    /** Max results for this task (leave empty to collect everything the search offers). */
    maxResults?: number;
}

export interface ActorInput {
    // Search configuration
    enableSearch?: boolean;
    searchTasks?: SearchTask[];
    /** Single-task convenience fields (used when searchTasks is empty). */
    keyword?: string;
    location?: string;

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Enrichment
    enableProfileDetails?: boolean;
    enableReviews?: boolean;
    maxReviewsPerBusiness?: number;

    // General settings
    searchMaxPages?: number;

    // Webhooks
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;

    // Proxy override (rarely needed; defaults to Apify RESIDENTIAL AU)
    proxyConfiguration?: {
        useApifyProxy?: boolean;
        apifyProxyGroups?: string[];
        apifyProxyCountry?: string;
        apifyProxyPassword?: string;
    };
}

export type WebhookFormat = 'json' | 'slack';

/**
 * One row per local business. Search rows carry name/phone/address/profile
 * link as listed in the directory; when profile details are enabled, extra
 * fields (website, email, hours, map position, rating) are filled when shown.
 */
export interface BusinessRecord {
    type: 'business';
    platform: 'truelocal';
    featureType: 'search' | 'scrape_by_url';
    businessId?: string;
    name: string;
    profileUrl: string;
    phone?: string;
    website?: string;
    email?: string;
    street?: string;
    suburb?: string;
    state?: string;
    postcode?: string;
    country?: string;
    fullAddress?: string;
    lat?: number;
    lng?: number;
    primaryCategory?: string;
    categories?: string[];
    description?: string;
    ratingValue?: number;
    reviewCount?: number;
    openingHours?: string;
    image?: string;
    reviews?: BusinessReview[];
    reviewsReturned?: number;
    searchKeyword?: string;
    searchLocation?: string;
    searchTaskIndex?: number;
    searchTaskLabel?: string;
    /** True when the full profile was collected for this row. */
    detailsFetched: boolean;
    scrapedAt: string;
}

export interface BusinessReview {
    author?: string;
    rating?: number;
    reviewBody?: string;
    datePublished?: string;
}

export type DatasetRecord = BusinessRecord & Record<string, unknown>;

export interface NormalizedSearchTask {
    keyword: string;
    location: string;
    maxResults?: number;
}

export interface NormalizedInput {
    enableSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    enableProfileDetails: boolean;
    enableReviews: boolean;
    maxReviewsPerBusiness: number;
    /** Internal run cap (owner env RUN_MAX_ITEMS); not a user-facing field. */
    maxTotalItems: number;
    searchMaxPages: number;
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

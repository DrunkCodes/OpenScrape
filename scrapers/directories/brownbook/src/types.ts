/**
 * Brownbook Real-Time Data — type definitions.
 *
 * One row per business. Rows collected from a search carry the fields the
 * directory already shows; enabling enrichment fills the same row with the
 * company's full profile and lead details. Rows are never filtered or dropped.
 */

export interface SearchTask {
    /** What to look for, e.g. `plumber`, `notary`, `dentist`. */
    keyword: string;
    /** City for this search, e.g. `New York`, `Houston`, `London`. Empty = worldwide. */
    location?: string;
    /** Country for this search, e.g. `United States`, `United Kingdom`. Empty = worldwide. */
    country?: string;
    /** Max results for this task (defaults to the run limit). */
    maxResults?: number;
}

export interface ActorInput {
    // Search configuration
    enableSearch?: boolean;
    searchTasks?: SearchTask[];
    /** Legacy single-task convenience fields (used when searchTasks is empty). */
    keyword?: string;
    location?: string;
    country?: string;

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Details & enrichment — independent toggles
    enableListingDetails?: boolean;
    enableLeadDetails?: boolean;
    /** Legacy master switch: implies both enrichments above. */
    enableEnrichment?: boolean;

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
export interface NormalizedSearchTask {
    keyword: string;
    location: string;
    country: string;
    maxResults?: number;
}

/**
 * One row per business.
 *
 * `detailsFetched` marks rows whose full company profile was collected;
 * `leadDetails` marks rows where website contact discovery ran. Both fill the
 * same row in place — no second row, no dropped partial records.
 */
export interface BusinessRecord {
    type: 'business';
    platform: 'brownbook';
    featureType: 'search' | 'scrape_by_url';
    name: string;
    /** Primary category shown for the business. */
    category?: string;
    /** Full category path, top level → most specific. */
    categories?: string[];
    description?: string;
    profileUrl: string;
    profileId?: string;
    phone?: string;
    mobile?: string;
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
    state?: string;
    zipCode?: string;
    country?: string;
    location?: string;
    lat?: number;
    lng?: number;
    rating?: number;
    reviewCount?: number;
    reviews?: ReviewItem[];
    logoUrl?: string;
    claimed?: boolean;
    yearEstablished?: string;
    businessHours?: string;
    /** True when the full company profile was collected for this row. */
    detailsFetched?: boolean;
    /** True when website lead enrichment (emails/socials) ran for this row. */
    leadDetails?: boolean;
    source?: string;
    /** The keyword this row was collected for. */
    searchKeyword?: string;
    /** The city this row was collected for. */
    searchLocation?: string;
    /** The country this row was collected for. */
    searchCountry?: string;
    searchTaskIndex?: number;
    searchTaskLabel?: string;
    scrapedAt: string;
}

export interface ReviewItem {
    date?: string;
    rating?: number;
    author?: string;
    text?: string;
}

export type DatasetRecord = BusinessRecord & Record<string, unknown>;

export interface NormalizedInput {
    enableSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    enableListingDetails: boolean;
    enableLeadDetails: boolean;
    maxItems: number;
    /** True when the free-tier cap (not a user setting) set `maxItems`. */
    paywallLimited: boolean;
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

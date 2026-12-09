/**
 * Bark Real-Time Data — type definitions.
 */

export interface SearchTask {
    /** Service category (e.g. "accountants", "personal trainers", "web design"). */
    category: string;
    /** "City, ST" for US, "City" for other markets — e.g. "New York, NY", "London". */
    location?: string;
    /** Max results for this task (defaults to the global maxItems). */
    maxResults?: number;
}

export interface ActorInput {
    // Directory search
    enableSearch?: boolean;
    searchTasks?: SearchTask[];
    /** Single-task convenience fields (used when searchTasks is empty). */
    category?: string;
    location?: string;

    // Profile URLs
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Lead details
    enableLeadDetails?: boolean;
    /** Max professional-profile fetches in parallel (1–4). */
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

/**
 * One row per professional. Directory rows include name/location/rating as
 * listed in the directory; when lead details are enabled, extra contact fields
 * (website, emails, socials) are filled when discoverable. Nothing is ever
 * filtered out — every discovered professional is exported.
 */
export interface ProRecord {
    type: 'pro';
    platform: 'bark';
    featureType: 'search' | 'scrape_by_url';
    name: string;
    profileUrl: string;
    profileId?: string;
    /** Directory category (display name) this row was collected under. */
    category?: string;
    /** Short description shown on the directory card / profile. */
    description?: string;
    /** Logo/avatar image URL when available. */
    imageUrl?: string;
    rating?: number;
    reviewCount?: number;
    certificateOfExcellence?: boolean;
    /** "City" or "City, Country" as shown on the card. */
    cardLocation?: string;
    city?: string;
    state?: string;
    country?: string;
    categories?: string[];
    responseTime?: string;
    /** Completed hires on Bark, when shown on the profile. */
    hiresOnBark?: number;
    servicesRemotely?: boolean;
    /** Text review highlights shown on the directory card. */
    cardReviews?: { author?: string; rating?: number; date?: string; text?: string }[];
    website?: string;
    email?: string;
    emails?: string[];
    socials?: string[];
    instagram?: string;
    facebook?: string;
    linkedin?: string;
    twitter?: string;
    searchLocation?: string;
    searchTaskIndex?: number;
    searchTaskLabel?: string;
    source?: string;
    /** True when lead details were collected for this row. */
    leadDetails?: boolean;
    detailsFetched?: boolean;
    scrapedAt: string;
}

export type DatasetRecord = ProRecord & Record<string, unknown>;

export interface NormalizedSearchTask {
    category: string;
    location: string;
    maxResults?: number;
}

export interface NormalizedInput {
    enableSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    enableLeadDetails: boolean;
    concurrency: number;
    maxItems: number;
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
    /** User-facing notes (e.g. "run cap reached — remaining searches skipped"). */
    notes: string[];
}

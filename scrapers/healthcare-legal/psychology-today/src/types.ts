/**
 * Psychology Today Real-Time Data — type definitions.
 */

export interface SearchTask {
    /** Directory category: `therapists` or `psychiatrists`. */
    category?: string;
    /** Optional practice-area filter (e.g. "anxiety", "depression"). */
    specialty?: string;
    /** "City, ST" — e.g. "New York, NY". */
    location: string;
    /** Max results for this task (defaults to the global maxItems). */
    maxResults?: number;
}

export interface ActorInput {
    // Search configuration
    enableSearch?: boolean;
    searchTasks?: SearchTask[];
    /** Single-task convenience fields (used when searchTasks is empty). */
    category?: string;
    specialty?: string;
    location?: string;

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Lead details
    enableLeadDetails?: boolean;

    // General settings
    maxItems?: number;
    searchMaxPages?: number;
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
 * One row per professional. Directory rows include name/location/contact as
 * listed in the directory; when lead details are enabled, extra contact fields
 * (practice website, emails, socials) are filled when discoverable.
 */
export interface TherapistRecord {
    type: 'therapist';
    platform: 'psychologytoday';
    featureType: 'search' | 'scrape_by_url';
    name: string;
    /** Practice / group name when listed. */
    practiceName?: string;
    profileUrl: string;
    profileId?: string;
    title?: string;
    specialty?: string;
    specialties?: string[];
    phone?: string;
    website?: string;
    email?: string;
    emails?: string[];
    /** Social profile URLs found on the professional's own website. */
    socials?: string[];
    street?: string;
    city?: string;
    state?: string;
    zipCode?: string;
    location?: string;
    lat?: number;
    lng?: number;
    acceptingNewPatients?: boolean;
    insurance?: string[];
    instagram?: string;
    facebook?: string;
    linkedin?: string;
    twitter?: string;
    category?: string;
    searchSpecialty?: string;
    searchLocation?: string;
    searchTaskIndex?: number;
    searchTaskLabel?: string;
    source?: string;
    /** True when lead details were collected for this row. */
    leadDetails?: boolean;
    scrapedAt: string;
}

export type DatasetRecord = TherapistRecord & Record<string, unknown>;

export interface NormalizedSearchTask {
    category: string;
    specialty: string;
    location: string;
    maxResults?: number;
}

export interface NormalizedInput {
    enableSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    enableLeadDetails: boolean;
    maxItems: number;
    searchMaxPages: number;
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

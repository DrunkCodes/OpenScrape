/**
 * Clutch Real-Time Data — type definitions.
 *
 * One row per company. A row collected from the directory carries the fields
 * the listing already shows; enabling the detail, review, or lead pass fills
 * the SAME row in place. Rows are never filtered or dropped.
 */

/** One directory lookup: a service to browse, optionally narrowed to a market. */
export interface SearchTask {
    /**
     * Clutch service to browse, e.g. `developers`, `web-designers`,
     * `agencies/digital-marketing`, or a full Clutch directory link.
     * Optional in the raw input so a half-filled row can be reported by name
     * instead of being silently dropped.
     */
    service?: string;
    /**
     * Optional narrow filter — a city, state, country, industry, or ownership
     * segment, e.g. `new-york`, `texas`, `uk`, `healthcare-industry`,
     * `women-owned`.
     */
    location?: string;
    /** Max rows this one lookup may contribute (defaults to the run limit). */
    maxResults?: number;
}

export interface ActorInput {
    // Company directory search
    enableCompanySearch?: boolean;
    searchTasks?: SearchTask[];

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Enrichment — independent toggles
    enableCompanyDetails?: boolean;
    enableReviews?: boolean;
    enableLeadDetails?: boolean;

    // Review depth
    reviewsPerCompany?: number;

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
    service: string;
    location: string;
    maxResults?: number;
}

/** Rating breakdown published on a company's page. */
export interface RatingBreakdown {
    overall?: number;
    quality?: number;
    schedule?: number;
    cost?: number;
    willingToRefer?: number;
}

/** One published client review. */
export interface ReviewRecord {
    reviewId?: string;
    title?: string;
    rating?: number;
    date?: string;
    /** Reviewer's role and company, e.g. "CTO, Fintech Startup". */
    reviewer?: string;
    reviewerName?: string;
    verified?: boolean;
    /** Review metric scores on the 5-point scale. */
    metrics?: RatingBreakdown;
    /** Services the client bought, as published on the review. */
    services?: string[];
    projectSize?: string;
    projectLength?: string;
    summary?: string;
    quote?: string;
}

/** One office / location listed on a company's page. */
export interface OfficeRecord {
    city?: string;
    state?: string;
    country?: string;
    postalCode?: string;
    address?: string;
    phone?: string;
    employees?: string;
    isHeadquarters?: boolean;
}

/**
 * One row per company.
 *
 * `detailsFetched` marks rows whose full company profile was collected;
 * `reviewsFetched` marks rows where the review pass ran; `leadDetails` marks
 * rows where website contact discovery ran. All three fill the same row in
 * place — no second row, no dropped partial records.
 */
export interface CompanyRecord {
    type: 'company';
    platform: 'clutch';
    featureType: 'company_search' | 'scrape_by_url';
    name: string;
    profileUrl: string;
    profileId?: string;
    /** Short headline the company publishes above its description. */
    tagline?: string;
    description?: string;
    website?: string;
    phone?: string;
    email?: string;
    emails?: string[];
    socials?: string[];
    instagram?: string;
    facebook?: string;
    linkedin?: string;
    twitter?: string;
    youtube?: string;
    /** Published average hourly rate, e.g. "$25 - $49 /hr". */
    hourlyRate?: string;
    hourlyRateMin?: number;
    hourlyRateMax?: number;
    /** Published minimum project size, e.g. "$25,000+". */
    minProjectSize?: string;
    minProjectSizeValue?: number;
    /** Published team-size band, e.g. "10 - 49". */
    employees?: string;
    employeesMin?: number;
    employeesMax?: number;
    /** Aggregate client rating on the 5-point scale. */
    rating?: number;
    reviewCount?: number;
    reviewBreakdown?: RatingBreakdown;
    /** Services the company is listed under. */
    services?: string[];
    /** Verification and credential badges the company has earned. */
    certifications?: string[];
    /** True when the listing is verified by the directory. */
    verified?: boolean;
    /** Verification level as published, e.g. "Premier Verified". */
    verificationLevel?: string;
    /** True when the listing is a paid placement. */
    sponsored?: boolean;
    address?: {
        street?: string;
        city?: string;
        state?: string;
        postalCode?: string;
        country?: string;
    };
    /** Headline location, e.g. "Orlando, FL". */
    location?: string;
    /** Every office the company lists. */
    offices?: OfficeRecord[];
    foundedYear?: number;
    logoUrl?: string;
    /** Published client reviews, when the review pass is enabled. */
    reviews?: ReviewRecord[];
    /** True when the full company profile was collected for this row. */
    detailsFetched?: boolean;
    /** True when the review pass ran for this row. */
    reviewsFetched?: boolean;
    /** True when website lead enrichment ran for this row. */
    leadDetails?: boolean;
    /** Internal: how many reviews this row should collect (never exported). */
    reviewsTarget?: number;
    /** Internal traceability tag for the row's origin. */
    source?: string;
    /** The service this row was collected for. */
    searchService?: string;
    /** The market/filter this row was collected for. */
    searchLocation?: string;
    searchTaskIndex?: number;
    searchTaskLabel?: string;
    scrapedAt: string;
}

export type DatasetRecord = CompanyRecord & Record<string, unknown>;

export interface NormalizedInput {
    enableCompanySearch: boolean;
    searchTasks: NormalizedSearchTask[];
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    enableCompanyDetails: boolean;
    enableReviews: boolean;
    enableLeadDetails: boolean;
    reviewsPerCompany: number;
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
    /** User-facing notes (e.g. "run cap reached — collection stopped there"). */
    notes: string[];
}

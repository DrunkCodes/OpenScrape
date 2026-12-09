/**
 * Himalayas Real-Time Data — Type Definitions
 *
 * Flat, stable remote-job record shapes. Full details are ADDED when available
 * (never used as a filter): every discovered job is exported either way.
 */

export type FeatureType = 'job_search' | 'browse_feed' | 'company_jobs' | 'scrape_by_url';

/** Webhook delivery format for real-time record pushes. */
export type WebhookFormat = 'json' | 'slack';

/** Apify proxy configuration from the input UI. */
export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export type JobSortOrder =
    | 'relevant'
    | 'recent'
    | 'salaryAsc'
    | 'salaryDesc'
    | 'nameAToZ'
    | 'nameZToA'
    | 'jobs';

export interface ActorInput {
    // Job search
    enableJobSearch?: boolean;
    jobKeywords?: string[];
    jobCountry?: string;
    worldwideOnly?: boolean;
    seniority?: string[];
    employmentType?: string[];
    jobSort?: JobSortOrder;
    jobsPerQuery?: number;
    fetchFullDetails?: boolean;

    // Browse feed
    enableBrowseFeed?: boolean;
    feedMaxJobs?: number;

    // Company jobs
    enableCompanyJobs?: boolean;
    companySlugs?: string[];
    jobsPerCompany?: number;

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    jobUrls?: string[];

    // Output
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

/** Fully normalized input handed to the feature runners. */
export interface NormalizedInput {
    enableJobSearch: boolean;
    jobKeywords: string[];
    jobCountry: string;
    worldwideOnly: boolean;
    seniority: string[];
    employmentType: string[];
    jobSort: JobSortOrder;
    jobsPerQuery: number;
    fetchFullDetails: boolean;

    enableBrowseFeed: boolean;
    feedMaxJobs: number;

    enableCompanyJobs: boolean;
    companySlugs: string[];
    jobsPerCompany: number;

    enableScrapeByUrl: boolean;
    jobUrls: string[];

    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

/** Flat remote-job row streamed to the dataset. */
export interface JobRecord {
    featureType: FeatureType;
    jobId: string | null;
    title: string | null;
    company: string | null;
    companySlug: string | null;
    companyLogo: string | null;
    location: string | null;
    locationRestrictions: string[];
    timezoneRestrictions: Array<number | string>;
    salary: string | null;
    salaryMin: number | null;
    salaryMax: number | null;
    salaryCurrency: string | null;
    salaryPeriod: string | null;
    snippet: string | null;
    categories: string[];
    seniority: string | null;
    postedAt: string | null;
    expiryDate: string | null;
    employmentType: string | null;
    descriptionText: string | null;
    detailsFetched: boolean;
    jobUrl: string;
    applicationLink: string | null;
    searchQuery: string | null;
    searchCountry: string | null;
    position: number | null;
    source: string;
    scrapedAt: string;
}

export type DatasetRecord = JobRecord;

/** Run context for features. */
export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
}

export type RunLogger = RunContext['log'];

/** Run actor result — written to the OUTPUT key-value store. */
export interface RunActorResult {
    totalPushed: number;
    enabledFeatures: string[];
    errors: string[];
    spendingLimitReached: boolean;
    paywall: PaywallSummary;
    finishedAt: string;
}

/** Paywall transparency object exposed in the run's OUTPUT/summary. */
export interface PaywallSummary {
    /** False when the platform pay-status env vars are absent (local dev). */
    detected: boolean;
    /** True when the user is on a paid Apify plan. */
    isPaying: boolean;
    /** The user's pricing tier, when known. */
    pricingTier: string | null;
    /** True when the run was stopped with no results (block mode). */
    blocked: boolean;
    /** True when the free-sample cap applied to this run. */
    limited: boolean;
    /** `limit` or `block`. */
    mode: string;
    /** Configured free-tier cap (null when no cap is in force). */
    freeTierMaxItems: number | null;
}

/** Local run options understood by localMain.ts (not part of platform input). */
export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

/** Empty job row with stable null fields. */
export function emptyJobRecord(): JobRecord {
    return {
        featureType: 'job_search',
        jobId: null,
        title: null,
        company: null,
        companySlug: null,
        companyLogo: null,
        location: null,
        locationRestrictions: [],
        timezoneRestrictions: [],
        salary: null,
        salaryMin: null,
        salaryMax: null,
        salaryCurrency: null,
        salaryPeriod: null,
        snippet: null,
        categories: [],
        seniority: null,
        postedAt: null,
        expiryDate: null,
        employmentType: null,
        descriptionText: null,
        detailsFetched: false,
        jobUrl: '',
        applicationLink: null,
        searchQuery: null,
        searchCountry: null,
        position: null,
        source: 'himalayas_search',
        scrapedAt: new Date().toISOString(),
    };
}

/**
 * Working Nomads Real-Time Data — Type Definitions
 *
 * Flat, stable record shapes for remote jobs. Detail enrichment fields are
 * ADDED when available (never used as a filter).
 */

export type RecordType = 'job';

export type FeatureType = 'job_search' | 'job_details' | 'scrape_by_url';

/** Webhook delivery format for real-time record pushes. */
export type WebhookFormat = 'json' | 'slack';

/** Apify proxy configuration from the input UI. */
export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    // Job search section
    enableJobSearch?: boolean;
    jobKeywords?: string[];
    jobCategories?: string[];
    jobLocation?: string;
    jobsMaxResults?: number;

    // Job details (enrich in place — added when available, never a filter)
    enableJobDetails?: boolean;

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
    jobCategories: string[];
    jobLocation: string;
    jobsMaxResults: number;

    enableJobDetails: boolean;

    enableScrapeByUrl: boolean;
    jobUrls: string[];

    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

/** Flat remote-job row. */
export interface JobRecord {
    featureType: FeatureType;
    recordType: 'job';
    jobId: string | null;
    title: string | null;
    companyName: string | null;
    category: string | null;
    tags: string[];
    location: string | null;
    remote: boolean | null;
    jobUrl: string | null;
    applyUrl: string | null;
    description: string | null;
    postedAt: string | null;
    detailsFetched: boolean;
    searchQuery: string | null;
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
        recordType: 'job',
        jobId: null,
        title: null,
        companyName: null,
        category: null,
        tags: [],
        location: null,
        remote: null,
        jobUrl: null,
        applyUrl: null,
        description: null,
        postedAt: null,
        detailsFetched: false,
        searchQuery: null,
        source: 'live_feed',
        scrapedAt: new Date().toISOString(),
    };
}

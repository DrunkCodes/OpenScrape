/**
 * Work at a Startup Real-Time Data — Type Definitions
 *
 * Flat, stable record shapes for startup jobs and YC companies, plus
 * lead details that are ADDED when available (never used as a filter).
 */

export type RecordType = 'job' | 'company';

export type FeatureType = 'jobs_feed' | 'company_profiles' | 'scrape_by_url';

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
    // Jobs section
    enableJobs?: boolean;
    jobKeywords?: string[];
    jobRoles?: string[];
    feedMaxJobs?: number;
    feedRemoteOnly?: boolean;

    // Companies section
    enableCompanies?: boolean;
    companyKeywords?: string[];
    feedMaxCompanies?: number;

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    jobUrls?: string[];
    companyUrls?: string[];

    // Lead details (contact enrichment — added when available, never a filter)
    enableLeadDetails?: boolean;

    // Output
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

/** Fully normalized input handed to the feature runners. */
export interface NormalizedInput {
    enableJobs: boolean;
    jobKeywords: string[];
    jobRoles: string[];
    feedMaxJobs: number;
    feedRemoteOnly: boolean;

    enableCompanies: boolean;
    companyKeywords: string[];
    feedMaxCompanies: number;

    enableScrapeByUrl: boolean;
    jobUrls: string[];
    companyUrls: string[];

    enableLeadDetails: boolean;

    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

/** Public founder summary attached to a company row when shown. */
export interface FounderSummary {
    name: string | null;
    linkedinUrl: string | null;
    bio: string | null;
}

/** Lead contact details for a company (added when available, never a filter). */
export interface CompanyLeadDetails {
    website: string | null;
    twitterUrl: string | null;
    facebookUrl: string | null;
    linkedinUrl: string | null;
    email: string | null;
    emails: string[];
    phone: string | null;
    phones: string[];
    address: string | null;
}

/** Flat startup job row. */
export interface JobRecord {
    featureType: FeatureType;
    recordType: 'job';
    jobId: string | null;
    title: string | null;
    companyName: string | null;
    companySlug: string | null;
    companyBatch: string | null;
    companyTagline: string | null;
    companyProfileUrl: string | null;
    jobUrl: string | null;
    location: string | null;
    workplaceType: string | null;
    remote: boolean | null;
    jobType: string | null;
    roleType: string | null;
    salary: string | null;
    salaryRange: string | null;
    equityRange: string | null;
    sponsorsVisa: string | null;
    minExperience: string | null;
    description: string | null;
    postedAt: string | null;
    searchQuery: string | null;
    detailsFetched: boolean;
    source: string;
    scrapedAt: string;
}

/** Flat startup company row. */
export interface CompanyRecord {
    featureType: FeatureType;
    recordType: 'company';
    companyId: string | null;
    name: string | null;
    slug: string | null;
    profileUrl: string | null;
    description: string | null;
    tagline: string | null;
    location: string | null;
    batch: string | null;
    industry: string | null;
    industries: string[];
    companySize: number | null;
    teamSize: number | null;
    logoUrl: string | null;
    website: string | null;
    email: string | null;
    emails: string[];
    phone: string | null;
    phones: string[];
    twitterUrl: string | null;
    facebookUrl: string | null;
    linkedinUrl: string | null;
    address: string | null;
    founders: FounderSummary[];
    openJobsCount: number | null;
    openJobs: Array<{
        jobId: string | null;
        title: string | null;
        location: string | null;
        jobType: string | null;
        salaryRange: string | null;
        jobUrl: string | null;
    }>;
    leadDetails: CompanyLeadDetails | null;
    detailsFetched: boolean;
    searchQuery: string | null;
    source: string;
    scrapedAt: string;
}

export type DatasetRecord = JobRecord | CompanyRecord;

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
        featureType: 'jobs_feed',
        recordType: 'job',
        jobId: null,
        title: null,
        companyName: null,
        companySlug: null,
        companyBatch: null,
        companyTagline: null,
        companyProfileUrl: null,
        jobUrl: null,
        location: null,
        workplaceType: null,
        remote: null,
        jobType: null,
        roleType: null,
        salary: null,
        salaryRange: null,
        equityRange: null,
        sponsorsVisa: null,
        minExperience: null,
        description: null,
        postedAt: null,
        searchQuery: null,
        detailsFetched: false,
        source: 'jobs_listing',
        scrapedAt: new Date().toISOString(),
    };
}

/** Empty company row with stable null fields. */
export function emptyCompanyRecord(): CompanyRecord {
    return {
        featureType: 'company_profiles',
        recordType: 'company',
        companyId: null,
        name: null,
        slug: null,
        profileUrl: null,
        description: null,
        tagline: null,
        location: null,
        batch: null,
        industry: null,
        industries: [],
        companySize: null,
        teamSize: null,
        logoUrl: null,
        website: null,
        email: null,
        emails: [],
        phone: null,
        phones: [],
        twitterUrl: null,
        facebookUrl: null,
        linkedinUrl: null,
        address: null,
        founders: [],
        openJobsCount: null,
        openJobs: [],
        leadDetails: null,
        detailsFetched: false,
        searchQuery: null,
        source: 'company_directory',
        scrapedAt: new Date().toISOString(),
    };
}

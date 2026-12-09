/**
 * Wellfound Real-Time Data — Type Definitions
 *
 * Flat, stable record shapes for startup jobs, companies, and people, plus
 * lead details that are ADDED when available (never used as a filter).
 */

export type RecordType = 'job' | 'company' | 'person';

export type FeatureType = 'jobs_feed' | 'company_profiles' | 'people_profiles';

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
    // Companies section
    enableCompanies?: boolean;
    companyKeywords?: string[];
    feedMaxCompanies?: number;

    // Jobs section
    enableJobs?: boolean;
    jobKeywords?: string[];
    feedMaxJobs?: number;
    feedRemoteOnly?: boolean;

    // People
    enablePeopleProfiles?: boolean;
    peopleUrls?: string[];

    // Lead details (contact enrichment — added when available, never a filter)
    enableLeadDetails?: boolean;

    // Output
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

/** Fully normalized input handed to the feature runners. */
export interface NormalizedInput {
    enableCompanies: boolean;
    enableJobs: boolean;
    companyKeywords: string[];
    jobKeywords: string[];
    feedRemoteOnly: boolean;
    feedMaxJobs: number;
    feedMaxCompanies: number;

    enablePeopleProfiles: boolean;
    peopleUrls: string[];

    enableLeadDetails: boolean;

    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

/** Social profile links attached to a record when discovered. */
export interface SocialLinks {
    linkedin: string | null;
    twitter: string | null;
    github: string | null;
    facebook: string | null;
    instagram: string | null;
    youtube: string | null;
    tiktok: string | null;
}

/** Lead contact details for a company (added when available, never a filter). */
export interface CompanyLeadDetails {
    website: string | null;
    email: string | null;
    emails: string[];
    phone: string | null;
    phones: string[];
    linkedinUrl: string | null;
    twitterUrl: string | null;
    facebookUrl: string | null;
    instagramUrl: string | null;
    address: string | null;
}

/** Lead contact details for a person (added when available, never a filter). */
export interface PersonLeadDetails {
    linkedinUrl: string | null;
    twitterUrl: string | null;
    githubUrl: string | null;
    email: string | null;
    website: string | null;
}

/** Flat startup job row. */
export interface JobRecord {
    featureType: FeatureType;
    recordType: 'job';
    jobId: string | null;
    title: string | null;
    companyName: string | null;
    companyProfileUrl: string | null;
    jobUrl: string | null;
    location: string | null;
    workplaceType: string | null;
    remote: boolean | null;
    salary: string | null;
    postedAt: string | null;
    searchQuery: string | null;
    source: string;
    scrapedAt: string;
}

/** Flat startup company row. */
export interface CompanyRecord {
    featureType: FeatureType;
    recordType: 'company';
    companyId: string | null;
    name: string | null;
    profileUrl: string | null;
    description: string | null;
    location: string | null;
    markets: string[];
    companySize: string | null;
    badges: string[];
    openJobsCount: number | null;
    logoUrl: string | null;
    website: string | null;
    email: string | null;
    emails: string[];
    phone: string | null;
    phones: string[];
    linkedinUrl: string | null;
    twitterUrl: string | null;
    facebookUrl: string | null;
    instagramUrl: string | null;
    address: string | null;
    leadDetails: CompanyLeadDetails | null;
    searchQuery: string | null;
    source: string;
    scrapedAt: string;
}

/** Flat startup person row. */
export interface PersonRecord {
    featureType: FeatureType;
    recordType: 'person';
    name: string | null;
    title: string | null;
    profileUrl: string | null;
    avatarUrl: string | null;
    linkedinUrl: string | null;
    twitterUrl: string | null;
    githubUrl: string | null;
    email: string | null;
    website: string | null;
    leadDetails: PersonLeadDetails | null;
    source: string;
    scrapedAt: string;
}

export type DatasetRecord = JobRecord | CompanyRecord | PersonRecord;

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
        companyProfileUrl: null,
        jobUrl: null,
        location: null,
        workplaceType: null,
        remote: null,
        salary: null,
        postedAt: null,
        searchQuery: null,
        source: 'startup_feed',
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
        profileUrl: null,
        description: null,
        location: null,
        markets: [],
        companySize: null,
        badges: [],
        openJobsCount: null,
        logoUrl: null,
        website: null,
        email: null,
        emails: [],
        phone: null,
        phones: [],
        linkedinUrl: null,
        twitterUrl: null,
        facebookUrl: null,
        instagramUrl: null,
        address: null,
        leadDetails: null,
        searchQuery: null,
        source: 'startup_directory',
        scrapedAt: new Date().toISOString(),
    };
}

/** Empty person row with stable null fields. */
export function emptyPersonRecord(): PersonRecord {
    return {
        featureType: 'people_profiles',
        recordType: 'person',
        name: null,
        title: null,
        profileUrl: null,
        avatarUrl: null,
        linkedinUrl: null,
        twitterUrl: null,
        githubUrl: null,
        email: null,
        website: null,
        leadDetails: null,
        source: 'profile',
        scrapedAt: new Date().toISOString(),
    };
}

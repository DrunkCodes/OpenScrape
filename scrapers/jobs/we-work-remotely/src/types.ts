export type FeatureType = 'job' | 'scrape_by_url';
export type JobDatePosted = 'any' | 'month' | 'week' | 'day';
export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    enableJobSearch?: boolean;
    jobKeywords?: string[];
    jobCategories?: string[];
    jobLocation?: string;
    jobCompany?: string;
    jobDatePosted?: JobDatePosted;
    jobsPerQuery?: number;
    searchFetchFullDetails?: boolean;

    enableScrapeByUrl?: boolean;
    jobUrls?: string[];

    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    };
}

export interface PaywallInfo {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
}

export interface RunActorResult {
    totalPushed: number;
    spendingLimitReached: boolean;
    paywall: PaywallInfo;
}

export interface WwrFeedJob {
    jobId: string;
    slug: string;
    title: string | null;
    company: string | null;
    location: string | null;
    category: string | null;
    jobType: string | null;
    tags: string[];
    jobUrl: string;
    companyUrl: string | null;
    companyLogo: string | null;
    descriptionHtml: string | null;
    descriptionText: string | null;
    postedAt: string | null;
    sourceCategory: string | null;
}

export interface JobRecord {
    featureType: FeatureType;
    jobId: string;
    title: string | null;
    company: string | null;
    companyUrl: string | null;
    companyLogo: string | null;
    location: string | null;
    category: string | null;
    jobType: string | null;
    tags: string[];
    jobUrl: string;
    applyUrl: string | null;
    descriptionText: string | null;
    descriptionHtml: string | null;
    postedAt: string | null;
    detailsFetched: boolean;
    searchQuery?: string | null;
    searchCategory?: string | null;
    sourceUrl?: string | null;
    position?: number | null;
    scrapedAt: string;
}

export type DatasetRecord = JobRecord;

export interface NormalizedInput {
    enableJobSearch: boolean;
    jobKeywords: string[];
    jobCategories: string[];
    jobLocation: string;
    jobCompany: string;
    jobDatePosted: JobDatePosted;
    jobsPerQuery: number;
    searchFetchFullDetails: boolean;

    enableScrapeByUrl: boolean;
    jobUrls: string[];

    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface JobFilterOptions {
    keyword?: string;
    company?: string;
    location?: string;
    datePosted?: JobDatePosted;
}

export interface MapJobContext {
    featureType: FeatureType;
    searchQuery?: string | null;
    searchCategory?: string | null;
    sourceUrl?: string | null;
    position?: number | null;
    detailsFetched?: boolean;
}

export type FeatureType = 'board_job' | 'scrape_by_url';
export type JobDatePosted = 'any' | 'month' | 'week' | 'day';
export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    enableBoardJobs?: boolean;
    companySlugs?: string[];
    jobKeywords?: string[];
    jobLocation?: string;
    jobDepartment?: string;
    remoteOnly?: boolean;
    jobDatePosted?: JobDatePosted;
    jobsPerCompany?: number;
    searchFetchFullDetails?: boolean;

    enableScrapeByUrl?: boolean;
    jobUrls?: string[];

    maxItems?: number;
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

export interface LeverBoardJob {
    jobId: string;
    companySlug: string;
    title: string | null;
    company: string | null;
    location: string | null;
    allLocations: string[];
    department: string | null;
    team: string | null;
    commitment: string | null;
    workplaceType: string | null;
    country: string | null;
    jobUrl: string;
    applyUrl: string | null;
    descriptionHtml: string | null;
    descriptionText: string | null;
    postedAt: string | null;
}

export interface JobRecord {
    featureType: FeatureType;
    jobId: string;
    companySlug: string | null;
    title: string | null;
    company: string | null;
    companyUrl: string | null;
    location: string | null;
    allLocations: string[];
    department: string | null;
    team: string | null;
    commitment: string | null;
    workplaceType: string | null;
    country: string | null;
    jobUrl: string;
    applyUrl: string | null;
    descriptionText: string | null;
    descriptionHtml: string | null;
    postedAt: string | null;
    detailsFetched: boolean;
    searchQuery?: string | null;
    searchCompany?: string | null;
    sourceUrl?: string | null;
    position?: number | null;
    scrapedAt: string;
}

export type DatasetRecord = JobRecord;

export interface NormalizedInput {
    enableBoardJobs: boolean;
    companySlugs: string[];
    jobKeywords: string[];
    jobLocation: string;
    jobDepartment: string;
    remoteOnly: boolean;
    jobDatePosted: JobDatePosted;
    jobsPerCompany: number;
    searchFetchFullDetails: boolean;

    enableScrapeByUrl: boolean;
    jobUrls: string[];

    maxItems: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface JobFilterOptions {
    keyword?: string;
    location?: string;
    department?: string;
    remoteOnly?: boolean;
    datePosted?: JobDatePosted;
}

export interface MapJobContext {
    featureType: FeatureType;
    searchQuery?: string | null;
    searchCompany?: string | null;
    sourceUrl?: string | null;
    position?: number | null;
    detailsFetched?: boolean;
}

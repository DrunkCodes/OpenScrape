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
    boardTokens?: string[];
    jobKeywords?: string[];
    jobLocation?: string;
    jobDepartment?: string;
    jobDatePosted?: JobDatePosted;
    jobsPerBoard?: number;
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

export interface GreenhouseBoardJob {
    jobId: string;
    boardToken: string;
    title: string | null;
    company: string | null;
    location: string | null;
    departments: string[];
    offices: string[];
    jobUrl: string;
    applyUrl: string | null;
    descriptionHtml: string | null;
    descriptionText: string | null;
    postedAt: string | null;
    updatedAt: string | null;
}

export interface JobRecord {
    featureType: FeatureType;
    jobId: string;
    boardToken: string | null;
    title: string | null;
    company: string | null;
    companyUrl: string | null;
    location: string | null;
    departments: string[];
    offices: string[];
    jobUrl: string;
    applyUrl: string | null;
    descriptionText: string | null;
    descriptionHtml: string | null;
    postedAt: string | null;
    updatedAt: string | null;
    detailsFetched: boolean;
    searchQuery?: string | null;
    searchBoard?: string | null;
    sourceUrl?: string | null;
    position?: number | null;
    scrapedAt: string;
}

export type DatasetRecord = JobRecord;

export interface NormalizedInput {
    enableBoardJobs: boolean;
    boardTokens: string[];
    jobKeywords: string[];
    jobLocation: string;
    jobDepartment: string;
    jobDatePosted: JobDatePosted;
    jobsPerBoard: number;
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
    datePosted?: JobDatePosted;
}

export interface MapJobContext {
    featureType: FeatureType;
    searchQuery?: string | null;
    searchBoard?: string | null;
    sourceUrl?: string | null;
    position?: number | null;
    detailsFetched?: boolean;
}

export type FeatureType =
    | 'job_search'
    | 'job_details'
    | 'company_jobs'
    | 'scrape_by_url';

export type WebhookFormat = 'json' | 'slack';

export type MarketCountry = 'GB' | 'US';

export type JobTypeFilter = 'any' | 'permanent' | 'contract';

export type DaysBack = '1' | '2' | '3' | '7';

export interface ActorInput {
    country?: string;

    enableJobSearch?: boolean;
    enableJobDetails?: boolean;
    enableCompanyJobs?: boolean;
    enableScrapeByUrl?: boolean;

    jobKeywords?: string[];
    jobKeyword?: string;
    jobTitle?: string;
    jobLocation?: string;
    jobType?: JobTypeFilter;
    jobDaysBack?: DaysBack | number;
    radiusMiles?: number;
    remoteOnly?: boolean;
    jobsPerQuery?: number;
    fetchJobDetails?: boolean;

    jobIds?: string[];
    jobUrls?: string[];

    companyNames?: string[];
    jobsPerCompany?: number;

    scrapeUrls?: string[];

    webhookUrl?: string;
    webhookFormat?: WebhookFormat;

    proxyConfiguration?: Record<string, unknown>;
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

export interface BaseRecord {
    featureType: FeatureType;
    scrapedAt: string;
    url: string;
}

/** Fast search card; enriched in place when full details are on. */
export interface JobSearchRecord extends BaseRecord {
    featureType: 'job_search';
    job_id: string | null;
    job_url: string;
    title: string | null;
    company: string | null;
    company_url: string | null;
    location: string | null;
    salary: string | null;
    job_type: string | null;
    industry: string | null;
    snippet: string | null;
    description_text: string | null;
    description_html: string | null;
    posted_date: string | null;
    start_date: string | null;
    duration: string | null;
    reference: string | null;
    apply_url: string | null;
    search_keyword: string | null;
    position: number;
    detailsFetched: boolean;
}

export interface JobDetailsRecord extends BaseRecord {
    featureType: 'job_details';
    job_id: string | null;
    job_url: string;
    title: string | null;
    company: string | null;
    company_url: string | null;
    location: string | null;
    salary: string | null;
    job_type: string | null;
    industry: string | null;
    snippet: string | null;
    description_text: string | null;
    description_html: string | null;
    posted_date: string | null;
    start_date: string | null;
    duration: string | null;
    reference: string | null;
    permalink: string | null;
    apply_url: string | null;
    agency_logo_url: string | null;
}

export interface CompanyJobsRecord extends BaseRecord {
    featureType: 'company_jobs';
    company_query: string;
    job_id: string | null;
    job_url: string;
    title: string | null;
    company: string | null;
    company_url: string | null;
    location: string | null;
    salary: string | null;
    job_type: string | null;
    industry: string | null;
    snippet: string | null;
    description_text: string | null;
    description_html: string | null;
    posted_date: string | null;
    start_date: string | null;
    duration: string | null;
    reference: string | null;
    apply_url: string | null;
    position: number;
    detailsFetched: boolean;
}

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    job_id: string | null;
    title: string | null;
    company: string | null;
    location: string | null;
    salary: string | null;
    job_type: string | null;
    description_text: string | null;
    data: Record<string, unknown>;
}

export type DatasetRecord =
    | JobSearchRecord
    | JobDetailsRecord
    | CompanyJobsRecord
    | UrlScrapeRecord;

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
}

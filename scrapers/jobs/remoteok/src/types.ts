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
    jobTags?: string[];
    jobTitle?: string;
    jobCompany?: string;
    jobLocation?: string;
    jobDatePosted?: JobDatePosted;
    jobsPerQuery?: number;

    enableScrapeByUrl?: boolean;
    jobUrls?: string[];

    maxItems?: number;
    includeRaw?: boolean;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export interface RunContext {
    pushData: (record: DatasetRecord) => Promise<void>;
    log: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    };
}

export interface RemoteOkApiJob {
    slug?: string;
    id?: string;
    epoch?: number;
    date?: string;
    company?: string;
    company_logo?: string;
    position?: string;
    tags?: string[];
    description?: string;
    location?: string;
    apply_url?: string;
    salary_min?: number;
    salary_max?: number;
    logo?: string;
    url?: string;
    [key: string]: unknown;
}

export interface JobRecord {
    featureType: FeatureType;
    jobId: string;
    slug: string | null;
    title: string | null;
    company: string | null;
    companyUrl: string | null;
    companyLogo: string | null;
    location: string | null;
    tags: string[];
    salary: string | null;
    salaryMin: number | null;
    salaryMax: number | null;
    employmentType: string | null;
    postedAt: string | null;
    descriptionText: string | null;
    descriptionHtml: string | null;
    applyUrl: string | null;
    jobUrl: string;
    searchQuery?: string | null;
    searchTag?: string | null;
    sourceUrl?: string | null;
    position?: number | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export type DatasetRecord = JobRecord;

export interface NormalizedInput {
    enableJobSearch: boolean;
    jobKeywords: string[];
    jobTags: string[];
    jobTitle: string;
    jobCompany: string;
    jobLocation: string;
    jobDatePosted: JobDatePosted;
    jobsPerQuery: number;

    enableScrapeByUrl: boolean;
    jobUrls: string[];

    maxItems: number;
    includeRaw: boolean;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface JobFilterOptions {
    keyword?: string;
    title?: string;
    company?: string;
    location?: string;
    datePosted?: JobDatePosted;
}

export interface MapJobContext {
    featureType: FeatureType;
    searchQuery?: string | null;
    searchTag?: string | null;
    sourceUrl?: string | null;
    position?: number | null;
    includeRaw?: boolean;
}
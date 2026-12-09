export type FeatureType = 'job' | 'company_job' | 'scrape_by_url';

export type JobExperienceLevel = 'entry_level' | 'mid_level' | 'senior_level';
export type JobType = 'fulltime' | 'parttime' | 'contract' | 'temporary' | 'internship';
export type JobRemote = 'onsite' | 'remote' | 'hybrid';
export type JobDatePosted = 'any' | 'month' | 'week' | 'day' | '3days';
export type JobSort = 'relevance' | 'date';
export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    // Job search (Indeed Jobs search box + filters)
    enableJobSearch?: boolean;
    jobKeywords?: string[];
    jobTitle?: string;
    jobCompany?: string;
    jobLocation?: string;
    jobExperienceLevels?: JobExperienceLevel[];
    jobTypes?: JobType[];
    jobRemote?: JobRemote[];
    jobDatePosted?: JobDatePosted;
    jobSort?: JobSort;
    jobsPerQuery?: number;
    radiusMiles?: number;
    fetchJobDetails?: boolean;

    // Company jobs
    enableCompanyJobs?: boolean;
    companyNames?: string[];
    jobsPerCompany?: number;

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    jobUrls?: string[];

    // Global
    country?: string;
    maxItems?: number;
    includeRaw?: boolean;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;

    /** @deprecated Use enableJobSearch + jobKeywords */
    enableSearch?: boolean;
    /** @deprecated Use jobKeywords + jobLocation */
    searchTasks?: Array<{ query: string; location?: string; jobsPerQuery?: number }>;
    /** @deprecated Use jobDatePosted */
    datePosted?: JobDatePosted;
    /** @deprecated Use jobSort */
    sort?: JobSort;
    /** @deprecated Use jobExperienceLevels */
    experienceLevels?: JobExperienceLevel[];
    /** @deprecated Use jobRemote */
    remoteFilter?: boolean;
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

export interface JobRecord {
    featureType: FeatureType;
    jobKey: string;
    title: string | null;
    company: string | null;
    companyUrl: string | null;
    companyLogo: string | null;
    companyRating: number | null;
    companyReviewCount: number | null;
    location: string | null;
    workplaceType: string | null;
    salary: string | null;
    jobTypes: string[];
    snippet: string | null;
    listedAtISO: string | null;
    postedTimeAgo: string | null;
    applyUrl: string | null;
    jobUrl: string;
    descriptionText: string | null;
    descriptionHtml: string | null;
    seniorityLevel: string | null;
    employmentType: string | null;
    jobFunction: string | null;
    industries: string | null;
    benefits: string[];
    requirements: string[];
    applicantCount: number | null;
    indeedApply: boolean | null;
    sponsored: boolean | null;
    newJob: boolean | null;
    searchQuery?: string | null;
    searchLocation?: string | null;
    searchCompany?: string | null;
    position?: number | null;
    sourceUrl?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export type DatasetRecord = JobRecord;

export interface NormalizedInput {
    enableJobSearch: boolean;
    jobKeywords: string[];
    jobTitle: string;
    jobCompany: string;
    jobLocation: string;
    jobExperienceLevels: JobExperienceLevel[];
    jobTypes: JobType[];
    jobRemote: JobRemote[];
    jobDatePosted: JobDatePosted;
    jobSort: JobSort;
    jobsPerQuery: number;
    radiusMiles: number;
    fetchJobDetails: boolean;

    enableCompanyJobs: boolean;
    companyNames: string[];
    jobsPerCompany: number;

    enableScrapeByUrl: boolean;
    jobUrls: string[];

    country: string;
    baseUrl: string;
    maxItems: number;
    includeRaw: boolean;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface SearchRequest {
    query: string;
    location: string;
    company?: string;
    start: number;
    datePosted: JobDatePosted;
    sort: JobSort;
    jobTypes: JobType[];
    experienceLevels: JobExperienceLevel[];
    remoteFilter: JobRemote[];
    radiusMiles: number;
}

export interface MosaicJobResult {
    jobkey?: string;
    displayTitle?: string;
    title?: string;
    company?: string;
    formattedLocation?: string;
    formattedRelativeTime?: string;
    pubDate?: number;
    snippet?: string;
    salarySnippet?: { salaryText?: string };
    estimatedSalary?: { min?: number; max?: number; type?: string };
    jobTypes?: string[];
    remoteWorkModel?: { type?: string };
    companyRating?: number;
    companyReviewCount?: number;
    indeedApplyEnabled?: boolean;
    sponsored?: boolean;
    newJob?: boolean;
    link?: string;
    companyBrandingAttributes?: { logoUrl?: string };
    companyOverviewLink?: string;
    taxonomyAttributes?: Array<{ label?: string; attributes?: Array<{ label?: string }> }>;
    [key: string]: unknown;
}

export interface MosaicSearchPayload {
    metaData?: {
        mosaicProviderJobCardsModel?: {
            results?: MosaicJobResult[];
            tierSummaries?: Array<{ jobCount?: number }>;
            csrfToken?: string;
            mobtk?: string;
            [key: string]: unknown;
        };
    };
}
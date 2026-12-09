export type WebhookFormat = 'json' | 'slack';

export type JobDatePosted = 'any' | 'month' | 'week' | 'day';
export type JobSort = 'relevant' | 'date';
export type EmployerSize = '' | '1' | '2' | '3' | '4' | '5';
export type JobType = 'full_time' | 'part_time' | 'contract' | 'temporary' | 'internship';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface UrlParamInput {
    key: string;
    value: string;
}

export interface ActorInput {
    jobKeywords?: string[];
    jobTitle?: string;
    jobCompany?: string;
    jobLocation?: string;
    jobTypes?: JobType[];
    jobDatePosted?: JobDatePosted;
    jobSort?: JobSort;
    easyApply?: boolean;
    remoteOnly?: boolean;
    minRating?: number;
    employerSizes?: EmployerSize;
    jobsPerQuery?: number;
    fetchJobDetails?: boolean;
    excludeJobIds?: string[];
    urlParams?: UrlParamInput[];

    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    countryId?: number;
    maxPagesPerQuery?: number;
    includeRaw?: boolean;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;

    /** @deprecated Use jobsPerQuery */
    maxItems?: number;
    /** @deprecated Renamed to fetchJobDetails */
    fetchJobDescriptions?: boolean;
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
    featureType: 'job';
    jobId: string;
    title: string | null;
    company: string | null;
    companyId: number | null;
    companyShortName: string | null;
    companyUrl: string | null;
    companyLogo: string | null;
    companyRating: number | null;
    divisionEmployerName: string | null;
    location: string | null;
    locationId: number | null;
    isRemote: boolean | null;
    jobUrl: string;
    applyUrl: string | null;
    seoUrl: string | null;
    salary: string | null;
    salarySource: string | null;
    payMin: number | null;
    payMax: number | null;
    payMedian: number | null;
    payCurrency: string | null;
    payPeriod: string | null;
    jobTitleId: number | null;
    occupationCategory: string | null;
    occupationCategoryId: number | null;
    advertiserType: string | null;
    sponsorshipLevel: number | null;
    ageInDays: number | null;
    postedAt: string | null;
    postedTimeAgo: string | null;
    easyApply: boolean | null;
    isSponsored: boolean | null;
    descriptionText: string | null;
    descriptionHtml: string | null;
    totalJobsCount: number | null;
    searchQuery: string | null;
    searchLocation: string | null;
    position: number | null;
    sourceUrl: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export type DatasetRecord = JobRecord;

export interface NormalizedInput {
    jobKeywords: string[];
    jobTitle: string;
    jobCompany: string;
    jobLocation: string;
    jobTypes: JobType[];
    jobDatePosted: JobDatePosted;
    jobSort: JobSort;
    easyApply: boolean;
    remoteOnly: boolean;
    minRating: number | null;
    employerSizes: EmployerSize;
    jobsPerQuery: number;
    fetchJobDetails: boolean;
    excludeJobIds: string[];
    urlParams: UrlParamInput[];

    enableScrapeByUrl: boolean;
    scrapeUrls: string[];

    countryId: number;
    maxPagesPerQuery: number;
    includeRaw: boolean;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export type LocationType = 'CITY' | 'STATE' | 'COUNTRY';

export interface ResolvedLocation {
    locationId: number;
    locationType: LocationType;
    label: string;
}

export interface JobSearchFilters {
    daysOld?: number | null;
    easyApply?: boolean;
    remoteOnly?: boolean;
    minRating?: number | null;
    employerSizes?: EmployerSize;
    jobTypes?: JobType[];
    urlParams?: UrlParamInput[];
}

export interface JobSearchPageResult {
    listings: Record<string, unknown>[];
    totalJobsCount: number | null;
    pageNumber: number;
    nextCursor: string | null;
    hasMore: boolean;
}

export interface JobDetailPayload {
    descriptionHtml: string | null;
    title: string | null;
    company: string | null;
    companyId: number | null;
    companyShortName: string | null;
    location: string | null;
    locationId: number | null;
    applyUrl: string | null;
    salarySource: string | null;
    divisionEmployerName: string | null;
    jobTitleId: number | null;
    occupationCategory: string | null;
    occupationCategoryId: number | null;
    advertiserType: string | null;
    sponsorshipLevel: number | null;
    raw?: Record<string, unknown>;
}
export type FeatureType = 'job' | 'company_job' | 'scrape_by_url';

export type JobType = 'fulltime' | 'parttime' | 'contract' | 'casual';
export type JobRemote = 'onsite' | 'remote' | 'hybrid';
export type JobDatePosted = 'any' | 'month' | 'week' | '3days' | 'day';
export type JobSort = 'relevance' | 'date';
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
    jobTitle?: string;
    jobCompany?: string;
    jobLocation?: string;
    jobTypes?: JobType[];
    jobRemote?: JobRemote[];
    jobDatePosted?: JobDatePosted;
    jobSort?: JobSort;
    jobsPerQuery?: number;
    fetchJobDetails?: boolean;

    enableCompanyJobs?: boolean;
    companyNames?: string[];
    jobsPerCompany?: number;

    enableScrapeByUrl?: boolean;
    jobUrls?: string[];

    country?: string;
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

export interface JobRecord {
    featureType: FeatureType;
    jobKey: string;
    title: string | null;
    company: string | null;
    companyUrl: string | null;
    companyLogo: string | null;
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
    classification: string | null;
    subClassification: string | null;
    bulletPoints: string[];
    isFeatured: boolean | null;
    isSponsored: boolean | null;
    advertiserId: string | null;
    employerId: string | null;
    roleId: string | null;
    searchQuery?: string | null;
    searchLocation?: string | null;
    searchCompany?: string | null;
    position?: number | null;
    sourceUrl?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export type DatasetRecord = JobRecord;

export interface SeekSiteConfig {
    baseUrl: string;
    seekSite: string;
    proxyCountry: string;
    label: string;
}

export interface NormalizedInput {
    enableJobSearch: boolean;
    jobKeywords: string[];
    jobTitle: string;
    jobCompany: string;
    jobLocation: string;
    jobTypes: JobType[];
    jobRemote: JobRemote[];
    jobDatePosted: JobDatePosted;
    jobSort: JobSort;
    jobsPerQuery: number;
    fetchJobDetails: boolean;

    enableCompanyJobs: boolean;
    companyNames: string[];
    jobsPerCompany: number;

    enableScrapeByUrl: boolean;
    jobUrls: string[];

    country: string;
    site: SeekSiteConfig;
    maxItems: number;
    includeRaw: boolean;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface SearchRequest {
    keywords: string;
    where: string;
    companyName?: string;
    advertiserId?: string;
    page: number;
    jobTypes: JobType[];
    jobRemote: JobRemote[];
    datePosted: JobDatePosted;
    sort: JobSort;
}

export interface SeekSearchJob {
    id?: string;
    title?: string;
    companyName?: string;
    teaser?: string;
    listingDate?: string;
    listingDateDisplay?: string;
    salaryLabel?: string;
    roleId?: string;
    isFeatured?: boolean;
    displayType?: string;
    bulletPoints?: string[];
    workTypes?: string[];
    workArrangements?: {
        displayText?: string;
        data?: Array<{ label?: { text?: string } }>;
    };
    locations?: Array<{ label?: string; countryCode?: string }>;
    classifications?: Array<{
        classification?: { description?: string };
        subclassification?: { description?: string };
    }>;
    branding?: { serpLogoUrl?: string };
    advertiser?: { id?: string; description?: string };
    employer?: { id?: string; name?: string; companyUrl?: string; relativeCompanyUrl?: string };
    [key: string]: unknown;
}

export interface SeekSearchResponse {
    data?: SeekSearchJob[];
    totalCount?: number;
    searchParams?: { keywords?: string; where?: string };
}

export interface SeekJobDetailResult {
    job?: {
        id?: string;
        title?: string;
        abstract?: string;
        content2?: string;
        shareLink?: string;
        isLinkOut?: boolean;
        listedAt?: { label?: string; dateTimeUtc?: string };
        salary?: { label?: string } | string | null;
        location?: { label?: string };
        workTypes?: { label?: string };
        advertiser?: { id?: string; name?: string };
        classifications?: Array<{ label?: string }>;
        products?: {
            bullets?: string[];
            branding?: { logo?: { url?: string } };
        };
        tracking?: { postedTime?: string };
        [key: string]: unknown;
    };
    workArrangements?: { label?: string };
    companyProfile?: {
        name?: string;
        companyUrl?: string;
        relativeCompanyUrl?: string;
        branding?: { logo?: string };
        [key: string]: unknown;
    };
    companySearchUrl?: string;
    [key: string]: unknown;
}

export interface ParsedSearchPage {
    jobs: SeekSearchJob[];
    totalCount: number | null;
    pageSize: number;
}
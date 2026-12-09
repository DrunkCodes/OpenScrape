export type FeatureType = 'job' | 'company_job' | 'scrape_by_url';

export type JobDatePosted = 'any' | 'month' | 'week' | 'day';
export type JobSort = 'relevance' | 'date';
export type JobRemote = 'remote' | 'hybrid' | 'onsite';
export type JobType = 'permanent' | 'contract' | 'temporary';
export type EmploymentHours = 'full_time' | 'part_time';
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
    jobEmploymentHours?: EmploymentHours[];
    jobRemote?: JobRemote[];
    jobDatePosted?: JobDatePosted;
    jobSort?: JobSort;
    graduateOnly?: boolean;
    directEmployerOnly?: boolean;
    hideTrainingJobs?: boolean;
    salaryFrom?: number;
    salaryTo?: number;
    proximityMiles?: number;
    jobsPerQuery?: number;
    fetchJobDetails?: boolean;

    enableCompanyJobs?: boolean;
    companyUrls?: string[];
    jobsPerCompany?: number;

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

export interface ReedSearchJobDetail {
    jobId: number;
    jobTitle?: string;
    jobType?: number;
    jobDescriptionSnippet?: string;
    dateCreated?: string;
    dateUpdated?: string;
    displayDate?: string;
    expiryDate?: string;
    displayLocationName?: string;
    countyLocation?: string;
    externalUrl?: string;
    isFullTime?: boolean;
    isPartTime?: boolean;
    isPriority?: boolean;
    isPromoted?: boolean;
    isTopJob?: boolean;
    ouId?: number;
    ouName?: string;
    ouType?: number;
    profileId?: number;
    salaryCurrencyId?: number;
    salaryDescription?: number;
    salaryFrom?: number;
    salaryTo?: number;
    salaryType?: number;
    taxonomyLevel1?: string;
    taxonomyLevel2?: string;
    remoteWorkingOption?: string;
    isTrainingJob?: boolean;
    isEasyApply?: boolean;
    eligibleUkOnly?: boolean;
    paymentModel?: string;
    [key: string]: unknown;
}

export interface ReedSearchJob {
    jobDetail: ReedSearchJobDetail;
    profileName?: string;
    profileUrl?: string;
    url?: string;
    ouUrl?: string;
    logoImage?: string;
    isAtsDirectApply?: boolean;
    [key: string]: unknown;
}

export interface ReedJobDetails {
    id: number;
    title?: string;
    description?: string;
    createdDate?: string;
    updatedDate?: string;
    displayDate?: string;
    expiryDate?: string;
    taxonomy?: string;
    breadcrumbs?: string[];
    isGraduate?: boolean;
    isEasyApply?: boolean;
    isRedirect?: boolean;
    isAgency?: boolean;
    isEmployer?: boolean;
    isReed?: boolean;
    isTemp?: boolean;
    isPermanent?: boolean;
    isContract?: boolean;
    jobOwner?: {
        profileName?: string;
        profileUrl?: string;
        profileLogoImage?: string;
        ouName?: string;
        companyProfileUrl?: string;
        profileId?: number;
        ouId?: number;
    };
    jobContractType?: { id?: number; name?: string; description?: string };
    jobEmploymentHours?: { isFullTime?: boolean; isPartTime?: boolean };
    jobLocation?: {
        locationName?: string;
        countyName?: string;
        regionName?: string;
        countryName?: string;
        workingOption?: string;
        inferredJobLocationType?: string;
        isRemoteJob?: boolean;
    };
    jobSalary?: {
        displaySalary?: string;
        from?: number;
        to?: number;
        type?: { id?: number; name?: string };
    };
    jobSector?: { id?: number; name?: string; parentName?: string };
    [key: string]: unknown;
}

export interface JobRecord {
    featureType: FeatureType;
    jobId: string;
    title: string | null;
    company: string | null;
    companyId: number | null;
    companyUrl: string | null;
    companyLogo: string | null;
    location: string | null;
    county: string | null;
    region: string | null;
    country: string | null;
    remoteWorkingOption: string | null;
    isRemote: boolean | null;
    salary: string | null;
    salaryMin: number | null;
    salaryMax: number | null;
    salaryPeriod: string | null;
    employmentType: string | null;
    contractType: string | null;
    isFullTime: boolean | null;
    isPartTime: boolean | null;
    isGraduate: boolean | null;
    isEasyApply: boolean | null;
    isPromoted: boolean | null;
    isFeatured: boolean | null;
    isAgency: boolean | null;
    isDirectEmployer: boolean | null;
    sector: string | null;
    parentSector: string | null;
    taxonomy: string | null;
    snippet: string | null;
    postedAt: string | null;
    updatedAt: string | null;
    expiresAt: string | null;
    descriptionText: string | null;
    descriptionHtml: string | null;
    applyUrl: string | null;
    jobUrl: string;
    totalResultsCount: number | null;
    searchQuery?: string | null;
    searchLocation?: string | null;
    searchCompany?: string | null;
    sourceUrl?: string | null;
    position?: number | null;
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
    jobTypes: JobType[];
    jobEmploymentHours: EmploymentHours[];
    jobRemote: JobRemote[];
    jobDatePosted: JobDatePosted;
    jobSort: JobSort;
    graduateOnly: boolean;
    directEmployerOnly: boolean;
    hideTrainingJobs: boolean;
    salaryFrom: number;
    salaryTo: number;
    proximityMiles: number;
    jobsPerQuery: number;
    fetchJobDetails: boolean;

    enableCompanyJobs: boolean;
    companyUrls: string[];
    jobsPerCompany: number;

    enableScrapeByUrl: boolean;
    jobUrls: string[];

    maxItems: number;
    includeRaw: boolean;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface SearchRequest {
    keywords: string;
    location: string;
    company?: string;
    pageNo: number;
    jobTypes: JobType[];
    jobEmploymentHours: EmploymentHours[];
    jobRemote: JobRemote[];
    jobSort: JobSort;
    graduateOnly: boolean;
    directEmployerOnly: boolean;
    hideTrainingJobs: boolean;
    salaryFrom: number;
    salaryTo: number;
    proximityMiles: number;
}

export interface SearchPageResult {
    count: number;
    jobs: ReedSearchJob[];
    pageNo: number;
    pageSize: number;
}

export interface JobFilterOptions {
    keyword?: string;
    title?: string;
    company?: string;
    datePosted?: JobDatePosted;
}

export interface MapJobContext {
    featureType: FeatureType;
    searchQuery?: string | null;
    searchLocation?: string | null;
    searchCompany?: string | null;
    sourceUrl?: string | null;
    position?: number | null;
    totalResultsCount?: number | null;
    includeRaw?: boolean;
}
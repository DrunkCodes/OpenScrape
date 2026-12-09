export type FeatureType = 'job' | 'company_job' | 'scrape_by_url';

export type JobExperienceLevel =
    | 'internship'
    | 'entry'
    | 'associate'
    | 'mid_senior'
    | 'director'
    | 'executive';

export type JobType = 'full_time' | 'part_time' | 'contract' | 'temporary' | 'internship';
export type JobRemote = 'onsite' | 'remote' | 'hybrid';
export type JobDatePosted = 'any' | 'month' | 'week' | 'day' | '3days';
export type JobSort = 'relevance' | 'date';
export type EducationLevel = 'high_school' | 'associate' | 'bachelor' | 'master' | 'doctorate';
export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    jobKeywords?: string[];
    jobTitle?: string;
    jobCompany?: string;
    jobSkills?: string[];
    jobLocation?: string;
    jobExperienceLevels?: JobExperienceLevel[];
    jobTypes?: JobType[];
    jobRemote?: JobRemote[];
    jobDatePosted?: JobDatePosted;
    jobSort?: JobSort;
    jobsPerQuery?: number;
    radiusMiles?: number;
    salaryMin?: number;
    salaryMax?: number;
    industryFilter?: string;
    educationLevels?: EducationLevel[];
    easyApply?: boolean;
    externalApplyOnly?: boolean;
    excludeListingKeys?: string[];
    fetchJobDetails?: boolean;

    enableCompanyJobs?: boolean;
    companyNames?: string[];
    jobsPerCompany?: number;

    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    country?: string;
    maxItems?: number;
    includeRaw?: boolean;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;

    /** @deprecated Use scrapeUrls */
    jobUrls?: string[];
    /** @deprecated Use jobRemote */
    remoteOnly?: boolean;
    /** @deprecated Use enableJobSearch pattern — job search is always on */
    enableJobSearch?: boolean;
    /** @deprecated Use jobsPerQuery */
    maxItemsLegacy?: number;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export interface RunActorResult {
    spendingLimitReached: boolean;
    totalPushed: number;
}

export interface RunContext {
    /** Returns false when the run must stop (e.g. user spending limit reached). */
    pushData: (record: DatasetRecord) => Promise<boolean>;
    log: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    };
}

export interface JobRecord {
    featureType: FeatureType;
    listingKey: string;
    title: string | null;
    company: string | null;
    companyUrl: string | null;
    companyLogo: string | null;
    location: string | null;
    city: string | null;
    state: string | null;
    country: string | null;
    workplaceType: string | null;
    isRemote: boolean | null;
    benefits: string | null;
    salary: string | null;
    payMin: number | null;
    payMax: number | null;
    payCurrency: string | null;
    payPeriod: string | null;
    employmentType: string | null;
    jobTypes: string[];
    seniorityLevel: string | null;
    educationLevel: string | null;
    snippet: string | null;
    listedAtISO: string | null;
    postedTimeAgo: string | null;
    ageInDays: number | null;
    applyUrl: string | null;
    jobUrl: string;
    descriptionText: string | null;
    descriptionHtml: string | null;
    industry: string | null;
    listingType: string | null;
    zipApply: boolean | null;
    sponsored: boolean | null;
    searchQuery?: string | null;
    searchLocation?: string | null;
    searchCompany?: string | null;
    position?: number | null;
    totalJobsCount?: number | null;
    sourceUrl?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export type DatasetRecord = JobRecord;

export interface NormalizedInput {
    jobKeywords: string[];
    jobTitle: string;
    jobCompany: string;
    jobSkills: string[];
    jobLocation: string;
    jobExperienceLevels: JobExperienceLevel[];
    jobTypes: JobType[];
    jobRemote: JobRemote[];
    jobDatePosted: JobDatePosted;
    jobSort: JobSort;
    jobsPerQuery: number;
    radiusMiles: number;
    salaryMin: number | null;
    salaryMax: number | null;
    industryFilter: string;
    educationLevels: EducationLevel[];
    easyApply: boolean;
    externalApplyOnly: boolean;
    excludeListingKeys: string[];
    fetchJobDetails: boolean;

    enableCompanyJobs: boolean;
    companyNames: string[];
    jobsPerCompany: number;

    enableScrapeByUrl: boolean;
    scrapeUrls: string[];

    country: string;
    maxItems: number;
    includeRaw: boolean;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface SearchRequest {
    search: string;
    location: string;
    radiusMiles: number;
    daysAgo: number | null;
    jobTypes: JobType[];
    jobRemote: JobRemote[];
    experienceLevels: JobExperienceLevel[];
    salaryMin: number | null;
    salaryMax: number | null;
    company?: string;
    skills?: string[];
    remoteOnly: boolean;
    easyApply: boolean;
    sort: JobSort;
    continueFrom?: string | null;
    page?: number;
}

export interface McpJobResult {
    title: string;
    company: string;
    location: string;
    is_remote: boolean;
    salary: { min_annual: number | null; max_annual: number | null } | null;
    company_logo: string | null;
    job_redirect_url: string;
    job_type: string | null;
    benefits: string | null;
    days_ago: number | null;
}

export interface McpSearchContent {
    request?: Record<string, unknown>;
    results?: McpJobResult[];
    status?: string;
    meta?: { count: number; offset: number; limit: number; total: number };
    warnings?: string[];
    errorMessage?: string;
}

export interface AppJobResult {
    listing_key?: string;
    name?: string;
    job_description?: string;
    hiring_company?: {
        name?: string;
        company_url?: string;
        logo_url?: string;
    };
    job_city?: string;
    job_state?: string;
    job_country?: string;
    employment_type?: string;
    posted_time?: string;
    compensation_min?: number | string;
    compensation_max?: number | string;
    compensation_interval?: string;
    compensation_currency?: string;
    buyer_type?: string;
    remote_type?: string;
    zipapply?: boolean;
    sponsored?: boolean;
    industry_name?: string;
    snippet?: string;
    url?: string;
    apply_url?: string;
    job_age?: number;
    is_remote?: boolean;
    benefits?: string;
    [key: string]: unknown;
}

export interface AppSearchPayload {
    jobs?: AppJobResult[];
    continue?: string | null;
    total_jobs?: number;
    [key: string]: unknown;
}

export interface PartnerJobResult {
    id?: string;
    name?: string;
    url?: string;
    job_age?: number;
    snippet?: string;
    industry_name?: string;
    salary_min_annual?: number;
    salary_max_annual?: number;
    hiring_company?: { name?: string; logo_url?: string };
    job_city?: string;
    job_state?: string;
    job_country?: string;
    employment_type?: string;
    [key: string]: unknown;
}

export interface PartnerSearchPayload {
    success?: boolean;
    total_jobs?: number;
    jobs?: PartnerJobResult[];
    [key: string]: unknown;
}

export interface SearchPageResult {
    jobs: AppJobResult[];
    continueToken: string | null;
    totalJobsCount: number | null;
    source: 'mcp' | 'app' | 'partner';
}
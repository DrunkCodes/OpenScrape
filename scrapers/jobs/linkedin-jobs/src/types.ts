export type JobExperienceLevel =
    | 'internship'
    | 'entry'
    | 'associate'
    | 'mid_senior'
    | 'director'
    | 'executive';
export type JobType = 'full_time' | 'part_time' | 'contract' | 'temporary' | 'internship' | 'volunteer';
export type JobRemote = 'onsite' | 'remote' | 'hybrid';
export type JobDatePosted = 'any' | 'month' | 'week' | 'day';
export type JobSort = 'relevance' | 'date';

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
    jobLocation?: string;
    jobExperienceLevels?: JobExperienceLevel[];
    jobTypes?: JobType[];
    jobRemote?: JobRemote[];
    jobDatePosted?: JobDatePosted;
    jobSort?: JobSort;
    jobsPerQuery?: number;
    fetchJobDetails?: boolean;
    includeRaw?: boolean;
    proxyConfiguration?: ProxyConfigurationInput;

    /** @deprecated Use jobsPerQuery */
    maxItems?: number;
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
    companyUrl: string | null;
    companyLogo: string | null;
    location: string | null;
    workplaceType: string | null;
    listedAtISO: string | null;
    postedTimeAgo: string | null;
    applyUrl: string | null;
    jobUrl: string;
    salary: string | null;
    descriptionText: string | null;
    descriptionHtml: string | null;
    seniorityLevel: string | null;
    employmentType: string | null;
    jobFunction: string | null;
    industries: string | null;
    applicantCount: number | null;
    easyApply: boolean | null;
    searchQuery?: string | null;
    position?: number | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export type DatasetRecord = JobRecord;

export interface NormalizedInput {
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
    fetchJobDetails: boolean;
    includeRaw: boolean;
}
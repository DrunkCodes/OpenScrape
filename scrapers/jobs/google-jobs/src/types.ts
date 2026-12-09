import type { ChargeResultLike } from './utils/spendingLimit.js';
import type { SearchRunState } from './utils/searchState.js';

export type JobDatePosted = 'any' | 'day' | 'week' | 'month';
export type JobType = 'full_time' | 'part_time' | 'contract' | 'internship' | 'temporary';
export type JobRemote = 'remote' | 'hybrid' | 'onsite';
export type WebhookFormat = 'json' | 'slack';
export type SourceMode = 'aggregator' | 'careers';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

/** @deprecated Legacy API — use jobKeywords + jobLocation */
export interface SearchTaskInput {
    query: string;
    location?: string;
    jobsPerQuery?: number;
}

export interface NormalizedSearchTask {
    taskIndex: number;
    label: string;
    query: string;
    location: string;
    jobsPerQuery: number;
}

export interface ActorInput {
    enableJobSearch?: boolean;
    enableGoogleCareers?: boolean;
    jobKeywords?: string[];
    jobTitle?: string;
    jobCompany?: string;
    jobLocation?: string;
    jobsPerQuery?: number;
    maxPagesPerQuery?: number;
    /** @deprecated Ignored — apply links are always collected without full descriptions */
    fetchJobDetails?: boolean;

    jobDatePosted?: JobDatePosted;
    jobTypes?: JobType[];
    jobRemote?: JobRemote[];
    radiusKm?: number | null;
    uule?: string;
    uds?: string;
    chips?: string;

    language?: string;
    country?: string;
    domain?: string;
    maxItems?: number;
    includeRaw?: boolean;
    maxConcurrency?: number;
    requestDelayMs?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;

    /** @deprecated Use enableJobSearch */
    enableSearch?: boolean;
    /** @deprecated Use enableGoogleCareers */
    enableCareers?: boolean;
    /** @deprecated Built from jobKeywords — still accepted for API compatibility */
    searchTasks?: SearchTaskInput[];
    /** @deprecated Use jobKeywords */
    queries?: string[];
    /** @deprecated Use jobLocation */
    location?: string;
    /** @deprecated Removed — always Playwright direct */
    searchMode?: string;
    /** @deprecated Removed — always headless */
    headless?: boolean;
    /** @deprecated Removed — always direct */
    careersUseProxy?: boolean;
    /** @deprecated Removed — always direct */
    searchUseProxy?: boolean;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export type PushDataFn = (record: DatasetRecord) => Promise<ChargeResultLike | void>;

export interface RunContext {
    pushData: (record: DatasetRecord) => Promise<boolean>;
    runState: SearchRunState;
    log: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    };
}

export interface RunActorResult {
    spendingLimitReached: boolean;
    totalPushed: number;
}

export interface ApplyOption {
    title: string | null;
    link: string | null;
}

export interface JobHighlight {
    title: string | null;
    items: string[];
}

export interface JobRecord {
    featureType: 'job';
    sourceMode?: SourceMode;
    jobId: string | null;
    htidocid: string | null;
    title: string | null;
    company: string | null;
    location: string | null;
    via: string | null;
    postedAt: string | null;
    postedAtLabel: string | null;
    scheduleType: string | null;
    salary: string | null;
    workplaceType: string | null;
    extensions: string[];
    description: string | null;
    descriptionHtml: string | null;
    jobHighlights: JobHighlight[];
    applyOptions: ApplyOption[];
    applyLink: string | null;
    thumbnail: string | null;
    shareLink: string | null;
    jobUrl: string | null;
    searchQuery: string | null;
    searchLocation: string | null;
    searchTaskIndex: number | null;
    searchTaskLabel: string | null;
    position: number | null;
    page: number | null;
    scrapedAt: string;
    raw?: unknown;
}

export interface SearchPageResult {
    jobs: JobRecord[];
    nextPageToken: string | null;
    filters?: unknown;
}

export type DatasetRecord = JobRecord;

export interface NormalizedInput {
    enableJobSearch: boolean;
    enableGoogleCareers: boolean;
    jobKeywords: string[];
    jobTitle: string;
    jobCompany: string;
    jobLocation: string;
    searchTasks: NormalizedSearchTask[];
    jobsPerQuery: number;
    maxPagesPerQuery: number;
    jobDatePosted: JobDatePosted;
    jobTypes: JobType[];
    jobRemote: JobRemote[];
    radiusKm: number | null;
    language: string;
    country: string;
    domain: string;
    maxItems: number;
    includeRaw: boolean;
    maxConcurrency: number;
    requestDelayMs: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
    uule?: string;
    uds?: string;
    chips?: string;
}
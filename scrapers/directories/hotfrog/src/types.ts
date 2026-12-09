export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface SearchTaskInput {
    keyword?: string;
    /** Alias kept for directory-style callers. */
    category?: string;
    location?: string;
    maxResults?: number;
}

export interface ActorInput {
    // Search
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    /** Simple-search mode toggle — off by default (task table takes priority when non-empty). */
    enableSimpleSearch?: boolean;
    /** Simple-search mode: one keyword (only used when enableSimpleSearch is true). */
    simpleKeyword?: string;
    /** Legacy alias for simpleKeyword. */
    keyword?: string;
    /** Legacy alias for simpleKeyword. */
    category?: string;
    /** Simple-search mode: one or more "City, ST" separated by semicolons, or "US". */
    simpleLocations?: string;
    /** Legacy alias for simpleLocations. */
    location?: string;
    maxResultsPerTask?: number;
    maxPagesPerTask?: number;
    /** Market selector: US | UK | CA | AU. */
    country?: string;

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Lead details (enabled per record; never filters rows out)
    enableLeadDetails?: boolean;

    // Global
    maxItems?: number;
    delayBetweenRequestsMs?: number;
    concurrency?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface NormalizedSearchTask {
    taskIndex: number;
    label: string;
    keyword: string;
    location: string;
    maxResults: number;
}

export interface NormalizedInput extends Omit<ActorInput, 'searchTasks' | 'webhookUrl' | 'webhookFormat'> {
    enableSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    maxResultsPerTask: number;
    maxPagesPerTask: number;
    country: string;
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    enableLeadDetails: boolean;
    maxItems: number;
    delayBetweenRequestsMs: number;
    concurrency: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface BusinessRecord {
    [key: string]: unknown;
    type: 'business';
    featureType: 'search' | 'scrape_by_url';
    platform: 'hotfrog';
    name: string;
    profileUrl: string;
    businessId?: string;
    phone?: string;
    phones?: string[];
    website?: string;
    email?: string;
    emails?: string[];
    street?: string;
    city?: string;
    state?: string;
    zipCode?: string;
    location?: string;
    country?: string;
    category?: string;
    categories?: string[];
    tags?: string[];
    description?: string;
    imageUrl?: string;
    reviewCount?: number;
    rating?: number;
    latitude?: number;
    longitude?: number;
    detailsFetched: boolean;
    searchKeyword?: string;
    searchLocation?: string;
    searchTaskIndex?: number;
    searchTaskLabel?: string;
    position?: number;
    scrapedAt: string;
}

export type DatasetRecord = BusinessRecord & Record<string, unknown>;

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunContext {
    pushData: (record: DatasetRecord) => Promise<boolean>;
    log: RunLogger;
    /** Set true when the user's max run charge is exhausted — features must stop. */
    spendingLimitReached: boolean;
}

export interface RunSummary {
    totalPushed: number;
    tasksRequested: number;
    tasksCompleted: number;
    leadDetailsEnabled: boolean;
    errors: string[];
    spendingLimitReached: boolean;
    paywall: PaywallOutput;
}

/** Transparency record for the free-tier gate (exposed in run output). */
export interface PaywallOutput {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

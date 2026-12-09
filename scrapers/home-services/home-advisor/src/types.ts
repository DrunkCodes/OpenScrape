export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface SearchTaskInput {
    category?: string;
    location?: string;
    zip?: string;
    maxResults?: number;
}

export interface ActorInput {
    // Search
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    /** Simple-search mode toggle — off by default (task table takes priority when non-empty). */
    enableSimpleSearch?: boolean;
    /** Simple-search mode: one trade (only used when enableSimpleSearch is true). */
    simpleCategory?: string;
    /** Simple-search mode: one or more "City, ST" separated by semicolons. */
    simpleLocations?: string;
    /** Legacy aliases for simpleCategory/simpleLocations (still accepted). */
    category?: string;
    location?: string;
    zip?: string;
    maxResultsPerTask?: number;
    maxPagesPerTask?: number;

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
    category: string;
    location: string;
    zip?: string;
    maxResults: number;
}

export interface NormalizedInput extends Omit<ActorInput, 'searchTasks' | 'webhookUrl' | 'webhookFormat'> {
    enableSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    maxResultsPerTask: number;
    maxPagesPerTask: number;
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    enableLeadDetails: boolean;
    maxItems: number;
    delayBetweenRequestsMs: number;
    concurrency: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface ProRecord {
    [key: string]: unknown;
    type: 'pro';
    featureType: 'search' | 'scrape_by_url';
    platform: 'homeadvisor';
    name: string;
    profileUrl: string;
    phone?: string;
    website?: string;
    email?: string;
    street?: string;
    city?: string;
    state?: string;
    zipCode?: string;
    location?: string;
    areaServed?: string;
    category?: string;
    services?: string[];
    rating?: number;
    reviewCount?: number;
    description?: string;
    imageUrl?: string;
    licensed?: boolean;
    insured?: boolean;
    backgroundChecked?: boolean;
    yearsInBusiness?: number | string;
    hireCount?: number | string;
    searchCategory?: string;
    searchLocation?: string;
    searchTaskIndex?: number;
    searchTaskLabel?: string;
    leadDetails?: boolean;
    websiteDomain?: string;
    websiteConfidence?: 'high' | 'medium' | 'low';
    websiteScore?: number;
    emails?: string[];
    phones?: string[];
    socials?: Record<string, string>;
    facebookUrl?: string;
    instagramUrl?: string;
    linkedinUrl?: string;
    scrapedAt: string;
    proId?: string;
    position?: number;
}

export type DatasetRecord = ProRecord & Record<string, unknown>;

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

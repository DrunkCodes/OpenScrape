export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface SearchTaskInput {
    trade?: string;
    location?: string;
    maxResults?: number;
}

export interface ActorInput {
    // Search
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    /** Legacy flat keys still accepted for single-task runs. */
    trade?: string;
    location?: string;
    maxResultsPerTask?: number;
    maxPagesPerTask?: number;

    // Profile & lead details
    enableProfileDetails?: boolean;
    maxReviewsPerProfile?: number;
    enableContactDiscovery?: boolean;

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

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
    trade: string;
    location: string;
    tradeSlug: string;
    locationSlug: string;
    maxResults: number;
}

export interface NormalizedInput
    extends Omit<ActorInput, 'searchTasks' | 'webhookUrl' | 'webhookFormat' | 'trade' | 'location'> {
    enableSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    maxResultsPerTask: number;
    maxPagesPerTask: number;
    enableProfileDetails: boolean;
    maxReviewsPerProfile: number;
    enableContactDiscovery: boolean;
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    maxItems: number;
    delayBetweenRequestsMs: number;
    concurrency: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface ReviewRecord {
    author?: string;
    rating?: number;
    date?: string;
    title?: string;
    body?: string;
}

export interface TradeRecord {
    [key: string]: unknown;
    type: 'trade';
    featureType: 'search' | 'scrape_by_url';
    platform: 'checkatrade';
    name: string;
    profileUrl: string;
    memberId?: string;
    phone?: string;
    phones?: string[];
    tradingName?: string;
    description?: string;
    summary?: string;
    primaryCategory?: string;
    skills?: string[];
    services?: string[];
    score?: number;
    ratingScale?: number;
    reviewCount?: number;
    reviews?: ReviewRecord[];
    memberSince?: string;
    vettingChecks?: number;
    guarantee?: string;
    areaServed?: string;
    location?: string;
    town?: string;
    postcode?: string;
    imageUrl?: string;
    photos?: string[];
    website?: string;
    websiteDomain?: string;
    websiteConfidence?: 'high' | 'medium' | 'low';
    websiteScore?: number;
    email?: string;
    emails?: string[];
    socials?: Record<string, string>;
    facebookUrl?: string;
    instagramUrl?: string;
    linkedinUrl?: string;
    twitterUrl?: string;
    profileDetails?: boolean;
    contactDiscovery?: boolean;
    searchTrade?: string;
    searchLocation?: string;
    searchTaskIndex?: number;
    searchTaskLabel?: string;
    position?: number;
    scrapedAt: string;
}

export type DatasetRecord = TradeRecord & Record<string, unknown>;

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunSummary {
    totalPushed: number;
    tasksRequested: number;
    tasksCompleted: number;
    profileDetailsEnabled: boolean;
    contactDiscoveryEnabled: boolean;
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

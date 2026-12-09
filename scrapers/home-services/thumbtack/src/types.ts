export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ProxyEnvConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
    poolSize?: number;
}

export interface SearchTaskInput {
    /** Trade or service keyword, or a category link taken straight from Thumbtack. */
    category?: string;
    /** "City, ST" — e.g. "Austin, TX". */
    location?: string;
    maxResults?: number;
}

export interface ActorInput {
    // Pro Search
    enableProSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    maxResultsPerTask?: number;
    /** How many related categories may be walked to fill a task's cap. */
    maxRelatedCategoriesPerTask?: number;

    // Lead details (enriches the same row; never filters rows out)
    enableLeadDetails?: boolean;

    // Pro Details
    enableProDetails?: boolean;
    proUrls?: string[];

    // Reviews
    enableReviews?: boolean;
    reviewUrls?: string[];
    maxReviewsPerPro?: number;

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Global
    maxItems?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface NormalizedSearchTask {
    taskIndex: number;
    label: string;
    category: string;
    location: string;
    maxResults: number;
}

export interface NormalizedInput extends Omit<ActorInput, 'searchTasks' | 'webhookUrl' | 'webhookFormat'> {
    enableProSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    maxResultsPerTask: number;
    maxRelatedCategoriesPerTask: number;
    enableLeadDetails: boolean;
    enableProDetails: boolean;
    proUrls: string[];
    enableReviews: boolean;
    reviewUrls: string[];
    maxReviewsPerPro: number;
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    maxItems: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export type ProFeatureType = 'pro_search' | 'pro_details' | 'scrape_by_url';

/** One US service pro / local business. */
export interface ProRecord {
    [key: string]: unknown;
    type: 'pro';
    featureType: ProFeatureType;
    platform: 'thumbtack';
    name: string;
    profileUrl: string;
    proId?: string | null;
    slug?: string | null;

    category?: string | null;
    categorySlug?: string | null;
    services?: string[];
    serviceAreas?: string[];

    city?: string | null;
    state?: string | null;
    zipCode?: string | null;
    location?: string | null;

    rating?: number | null;
    reviewCount?: number | null;
    reviewQualifier?: string | null;
    publishedReviewCount?: number | null;
    latestReviewDate?: string | null;

    badges?: string[];
    isTopPro?: boolean | null;
    isLicensed?: boolean | null;
    isBackgroundChecked?: boolean | null;

    hiresCount?: number | null;
    responseTimeHours?: number | null;
    startingPrice?: string | null;
    priceSource?: string | null;
    highlightedReview?: string | null;
    thumbnailUrl?: string | null;

    description?: string | null;
    businessType?: string | null;
    foundingYear?: string | null;
    numberOfEmployees?: number | null;

    searchCategory?: string | null;
    searchLocation?: string | null;
    searchTaskIndex?: number | null;
    searchTaskLabel?: string | null;
    position?: number | null;
    detailsFetched?: boolean;
    scrapedAt: string;
}

/** One published review for a pro. */
export interface ReviewRecord {
    [key: string]: unknown;
    type: 'review';
    featureType: 'review';
    platform: 'thumbtack';
    proId?: string | null;
    proName?: string | null;
    profileUrl: string;
    category?: string | null;
    city?: string | null;
    state?: string | null;
    authorName?: string | null;
    rating?: number | null;
    reviewDate?: string | null;
    text?: string | null;
    scrapedAt: string;
}

export type DatasetRecord = (ProRecord | ReviewRecord) & Record<string, unknown>;

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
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

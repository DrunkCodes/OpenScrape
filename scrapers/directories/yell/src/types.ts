export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface SearchTaskInput {
    keyword?: string;
    location?: string;
    maxResults?: number;
    /** Legacy flat keys still accepted for single-task runs. */
    trade?: string;
}

export interface ActorInput {
    // Search
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    /** Legacy flat keys still accepted for single-task runs. */
    keyword?: string;
    trade?: string;
    location?: string;
    maxResultsPerTask?: number;
    maxPagesPerTask?: number;

    // Business details & reviews
    enableBusinessDetails?: boolean;
    maxReviewsPerBusiness?: number;
    enableContactDiscovery?: boolean;
    /** Read each business's own known website for a contact email. */
    fetchEmails?: boolean;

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
    keyword: string;
    location: string;
    keywordSlug: string;
    locationSlug: string;
    maxResults: number;
}

export interface NormalizedInput
    extends Omit<ActorInput, 'searchTasks' | 'webhookUrl' | 'webhookFormat' | 'keyword' | 'trade' | 'location'> {
    enableSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    maxResultsPerTask: number;
    maxPagesPerTask: number;
    enableBusinessDetails: boolean;
    maxReviewsPerBusiness: number;
    enableContactDiscovery: boolean;
    fetchEmails: boolean;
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

export interface BusinessRecord {
    [key: string]: unknown;
    type: 'business';
    featureType: 'search' | 'scrape_by_url';
    platform: 'yell';
    name: string;
    profileUrl: string;
    businessId?: string;
    phone?: string;
    phones?: string[];
    phoneLabels?: string[];
    strapline?: string;
    description?: string;
    primaryCategory?: string;
    categories?: string[];
    services?: string[];
    rating?: number;
    ratingScale?: number;
    reviewCount?: number;
    reviews?: ReviewRecord[];
    address?: string;
    streetAddress?: string;
    town?: string;
    postcode?: string;
    areaServed?: string;
    location?: string;
    latitude?: number;
    longitude?: number;
    openingHours?: string[];
    imageUrl?: string;
    photos?: string[];
    website?: string;
    websiteDomain?: string;
    websiteConfidence?: 'high' | 'medium' | 'low';
    websiteScore?: number;
    email?: string;
    emails?: string[];
    emailDiscovery?: boolean;
    socials?: Record<string, string>;
    facebookUrl?: string;
    instagramUrl?: string;
    linkedinUrl?: string;
    twitterUrl?: string;
    sponsored?: boolean;
    yearsWithYell?: string;
    businessDetails?: boolean;
    contactDiscovery?: boolean;
    searchKeywords?: string;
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

export interface RunSummary {
    totalPushed: number;
    tasksRequested: number;
    tasksCompleted: number;
    businessDetailsEnabled: boolean;
    contactDiscoveryEnabled: boolean;
    emailsEnabled: boolean;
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

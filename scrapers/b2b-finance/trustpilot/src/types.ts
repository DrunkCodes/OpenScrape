export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface SearchTaskInput {
    query?: string;
    country?: string;
    maxResults?: number;
}

export interface ActorInput {
    // Company search
    enableCompanySearch?: boolean;
    searchTasks?: SearchTaskInput[];
    /** Legacy flat keys still accepted for single-task runs. */
    query?: string;
    searchMaxResults?: number;
    maxPagesPerTask?: number;

    // Company details (enrich in place)
    enableCompanyDetails?: boolean;

    // Category browse
    enableCategoryBrowse?: boolean;
    categories?: string[];
    categoryMaxResults?: number;

    // Reviews
    enableReviews?: boolean;
    reviewUrls?: string[];
    maxReviewsPerCompany?: number;

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Global
    maxItems?: number;
    concurrency?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface NormalizedSearchTask {
    taskIndex: number;
    label: string;
    query: string;
    country: string;
    maxResults: number;
}

export interface NormalizedInput
    extends Omit<ActorInput, 'searchTasks' | 'webhookUrl' | 'webhookFormat' | 'query'> {
    enableCompanySearch: boolean;
    searchTasks: NormalizedSearchTask[];
    searchMaxResults: number;
    maxPagesPerTask: number;
    enableCompanyDetails: boolean;
    enableCategoryBrowse: boolean;
    categories: string[];
    categoryMaxResults: number;
    enableReviews: boolean;
    reviewUrls: string[];
    maxReviewsPerCompany: number;
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    maxItems: number;
    concurrency: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface VerificationInfo {
    verifiedUserIdentity?: boolean;
    verifiedByGoogle?: boolean;
    verifiedPaymentMethod?: boolean;
    verifiedByPersona?: boolean;
}

export interface CompanyRecord {
    [key: string]: unknown;
    type: 'company';
    featureType: 'search' | 'category' | 'company_details' | 'scrape_by_url';
    platform: 'trustpilot';
    companyId?: string | null;
    name?: string | null;
    domain?: string | null;
    profileUrl?: string | null;
    website?: string | null;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
    city?: string | null;
    postalCode?: string | null;
    country?: string | null;
    countryCode?: string | null;
    rating?: number | null;
    stars?: number | null;
    reviewCount?: number | null;
    reviewCountLast12Months?: number | null;
    categories?: string[];
    categoryIds?: string[];
    topLevelCategory?: string | null;
    midLevelCategory?: string | null;
    primaryCategory?: string | null;
    isClaimed?: boolean | null;
    isClosed?: boolean | null;
    isTemporarilyClosed?: boolean | null;
    verification?: VerificationInfo | null;
    responseRate?: number | null;
    averageDaysToReply?: number | null;
    claimedDate?: string | null;
    profileImageUrl?: string | null;
    detailsFetched?: boolean;
    searchQuery?: string | null;
    searchTaskIndex?: number | null;
    searchTaskLabel?: string | null;
    categoryId?: string | null;
    position?: number | null;
    scrapedAt: string;
}

export interface ReviewRecord {
    [key: string]: unknown;
    type: 'review';
    featureType: 'reviews';
    platform: 'trustpilot';
    reviewId?: string | null;
    companyId?: string | null;
    companyName?: string | null;
    companyDomain?: string | null;
    companyUrl?: string | null;
    rating?: number | null;
    title?: string | null;
    text?: string | null;
    language?: string | null;
    author?: string | null;
    authorId?: string | null;
    authorReviewCount?: number | null;
    authorCountryCode?: string | null;
    date?: string | null;
    experiencedDate?: string | null;
    likes?: number | null;
    source?: string | null;
    verified?: boolean | null;
    replyText?: string | null;
    replyDate?: string | null;
    scrapedAt: string;
}

export type DatasetRecord = CompanyRecord | ReviewRecord;

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunSummary {
    totalPushed: number;
    companiesPushed: number;
    reviewsPushed: number;
    tasksRequested: number;
    tasksCompleted: number;
    companyDetailsEnabled: boolean;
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

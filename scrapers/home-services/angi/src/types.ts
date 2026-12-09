export type WebhookFormat = 'json' | 'slack';

export type FeatureType = 'pro_search' | 'profile_details' | 'reviews' | 'lead_details' | 'scrape_by_url';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface SearchTaskInput {
    /** Trade or service, e.g. "roofing", "plumber", "ac repair". */
    category?: string;
    /** US city with state, e.g. "Austin, TX". */
    location?: string;
    maxResults?: number;
}

export interface ActorInput {
    // Pro search
    enableProSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    maxResultsPerTask?: number;
    maxPagesPerTask?: number;

    // Profile details (enriches each business in place)
    enableProfileDetails?: boolean;

    // Reviews
    enableReviews?: boolean;
    maxReviewsPerBusiness?: number;

    // Lead details (enriches each business in place)
    enableLeadDetails?: boolean;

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
    /** What the user typed. */
    category: string;
    /** The trade the directory publishes for that keyword. */
    categorySlug: string;
    /** Human trade label for reporting. */
    categoryLabel: string;
    location: string;
    citySlug: string;
    stateAbbr: string;
    locationDisplay: string;
    maxResults: number;
}

export interface NormalizedInput extends Omit<ActorInput, 'searchTasks' | 'webhookUrl' | 'webhookFormat'> {
    enableProSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    maxResultsPerTask: number;
    maxPagesPerTask: number;
    enableProfileDetails: boolean;
    enableReviews: boolean;
    maxReviewsPerBusiness: number;
    enableLeadDetails: boolean;
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    maxItems: number;
    delayBetweenRequestsMs: number;
    concurrency: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface ReviewBreakdownEntry {
    stars: number;
    percent: number;
}

export interface FaqEntry {
    question: string;
    answer: string;
}

/** Fields every business-shaped row carries. */
export interface ProFields {
    /** Business name — required by the dataset schema on every row. */
    name: string;
    platform: 'angi';
    proId: string | null;
    profileUrl: string;
    category: string | null;
    categoryLabel: string | null;
    services: string[];
    /** Individual service categories the profile publishes. */
    serviceCategories: string[];
    rating: number | null;
    reviewCount: number | null;
    reviewBreakdown: ReviewBreakdownEntry[];
    street: string | null;
    city: string | null;
    state: string | null;
    zipCode: string | null;
    location: string | null;
    areaServed: string | null;
    phone: string | null;
    phones: string[];
    website: string | null;
    websiteDomain: string | null;
    websiteConfidence: 'high' | 'medium' | 'low' | null;
    websiteScore: number | null;
    email: string | null;
    emails: string[];
    socials: Record<string, string>;
    facebookUrl: string | null;
    instagramUrl: string | null;
    linkedinUrl: string | null;
    description: string | null;
    businessHighlights: string[];
    amenities: Record<string, string>;
    badges: string[];
    acceptedPayments: string[];
    faqs: FaqEntry[];
    inBusinessSince: number | null;
    yearsInBusiness: number | null;
    responseTime: string | null;
    responseRate: string | null;
    homeownerRecommendation: number | null;
    recentQuoteRequests: number | null;
    reviewSnippet: string | null;
    logoUrl: string | null;
    imageUrl: string | null;
    images: string[];
    /** True once the full profile has been merged into this row. */
    detailsFetched: boolean;
    /** True once a verified website / contact details were merged in. */
    leadDetails: boolean;
    scrapedAt: string;
}

export interface ProRecord extends ProFields {
    type: 'pro';
    featureType: Extract<FeatureType, 'pro_search' | 'scrape_by_url'>;
    searchCategory: string | null;
    searchLocation: string | null;
    searchTaskIndex: number | null;
    searchTaskLabel: string | null;
    position: number | null;
}

export interface ReviewRecord {
    type: 'review';
    featureType: 'reviews';
    platform: 'angi';
    reviewId: string | null;
    proId: string | null;
    proName: string;
    profileUrl: string;
    category: string | null;
    location: string | null;
    author: string | null;
    rating: number | null;
    title: string | null;
    body: string | null;
    date: string | null;
    dateText: string | null;
    verified: boolean;
    recommend: boolean | null;
    projectCost: string | null;
    responseFromPro: string | null;
    scrapedAt: string;
}

export type DatasetRecord = ProRecord | ReviewRecord;

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunSummary {
    totalPushed: number;
    totalPros: number;
    totalReviews: number;
    tasksRequested: number;
    tasksCompleted: number;
    profileDetailsEnabled: boolean;
    reviewsEnabled: boolean;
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

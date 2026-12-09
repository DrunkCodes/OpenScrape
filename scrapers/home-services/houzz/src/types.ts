/**
 * Houzz Real-Time Scraper — shared type definitions.
 *
 * Field names deliberately mirror the proven Houzz collection layer so the
 * dataset shape stays stable across the web app and this Actor.
 */

export type ProfessionalFeatureType = 'search' | 'provider_details';
export type FeatureType = ProfessionalFeatureType | 'reviews';
export type WebhookFormat = 'json' | 'slack';

/** One category + location pair. */
export interface SearchTaskInput {
    query: string;
    location?: string;
    maxResults?: number;
}

/** Raw input as delivered by the Apify platform (UI, API, or MCP). */
export interface ActorInput {
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    queries?: string[];
    locations?: string[];
    maxResultsPerTask?: number;
    maxResultSetsPerTask?: number;

    enableLeadDetails?: boolean;
    leadDetailsSiteLookups?: number;

    enableProfileDetails?: boolean;
    profileUrls?: string[];

    enableReviews?: boolean;
    reviewProfileUrls?: string[];

    maxItems?: number;

    webhookUrl?: string;
    webhookFormat?: WebhookFormat;

    proxyConfiguration?: ProxyConfigurationInput;
}

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

/** Fully defaulted input used by the runner. */
export interface NormalizedInput {
    enableSearch: boolean;
    searchTasks: Required<SearchTaskInput>[];
    maxResultsPerTask: number;
    maxResultSetsPerTask: number;

    enableLeadDetails: boolean;
    leadDetailsSiteLookups: number;

    enableProfileDetails: boolean;
    profileUrls: string[];

    enableReviews: boolean;
    reviewProfileUrls: string[];

    maxItems: number;

    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface AddressRecord {
    street: string | null;
    city: string | null;
    state: string | null;
    zipCode: string | null;
    country: string | null;
}

export interface LicenseInfo {
    number: string | null;
    type: string | null;
    issuedBy: string | null;
    businessName: string | null;
    status: string | null;
}

export interface SocialLinks {
    facebook?: string | null;
    instagram?: string | null;
    twitter?: string | null;
    linkedin?: string | null;
    youtube?: string | null;
    pinterest?: string | null;
    tiktok?: string | null;
}

export interface ReviewSnippet {
    text: string | null;
    author: string | null;
}

/** One professional / business row. */
export interface ProfessionalRecord {
    featureType: ProfessionalFeatureType;
    name: string | null;
    proId: string | null;
    profileUrl: string | null;
    category: string | null;
    contactName: string | null;

    phone: string | null;
    phones: string[];
    website: string | null;
    email: string | null;
    emails: string[];

    address: AddressRecord | null;
    location: string | null;
    city: string | null;
    state: string | null;
    zipCode: string | null;
    country: string | null;
    latitude: number | null;
    longitude: number | null;

    rating: number | null;
    reviewCount: number | null;
    description: string | null;
    thumbnail: string | null;
    images: string[];

    socials: SocialLinks | null;
    linkedinUrl: string | null;
    facebookUrl: string | null;
    instagramUrl: string | null;
    twitterUrl: string | null;

    badges: string[];
    standouts: string[];
    merits: string[];
    services: string[];
    serviceAreas: string[];

    licenseNumber: string | null;
    licenseInfo: LicenseInfo | null;
    verified: boolean | null;
    licenseVerified: boolean | null;
    costEstimate: string | null;
    awards: string[];

    projectCount: number | null;
    status: string | null;
    mostRecentReview: ReviewSnippet | null;
    featuredReview: ReviewSnippet | null;

    /** True once the extra lead details for this row have been collected. */
    leadDetailsComplete: boolean | null;

    searchQuery: string | null;
    searchLocation: string | null;
    searchTaskIndex: number | null;
    searchTaskLabel: string | null;
    position: number | null;
    scrapedAt: string;
}

/** One review row. */
export interface ReviewRecord {
    featureType: 'reviews';
    reviewId: string | null;
    proId: string | null;
    proName: string | null;
    profileUrl: string | null;
    authorName: string | null;
    rating: number | null;
    text: string | null;
    publishedAt: string | null;
    projectDescription: string | null;
    ownerResponse: string | null;
    scrapedAt: string;
}

export type DatasetRecord = ProfessionalRecord | ReviewRecord;

export type RunLogger = {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
};

/** Runner call context. `pushData` returns false once the budget is exhausted. */
export interface RunContext {
    pushData: (record: DatasetRecord) => Promise<boolean | void>;
    log: RunLogger;
}

export interface PaywallSummary {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    blocked: boolean;
    limited: boolean;
    freeTierMaxItems: number | null;
}

export type StoppedReason =
    | 'completed'
    | 'max_items'
    | 'spending_limit'
    | 'free_tier_limit'
    | 'free_tier_blocked';

/** Visible in the run's OUTPUT for full transparency. */
export interface RunSummary {
    totalPushed: number;
    spendingLimitReached: boolean;
    stoppedReason: StoppedReason;
    paywall: PaywallSummary;
    errors: string[];
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

/** Owner-side connection settings read from environment variables. */
export interface ProxyEnvConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
    poolSize?: number;
}

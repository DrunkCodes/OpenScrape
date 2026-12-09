/**
 * Healthgrades Real-Time Data — type definitions.
 *
 * One row per provider (search results, provider details, or URL/NPI lookups).
 */

export type WebhookFormat = 'json' | 'slack';

export type SortOrder = 'relevant' | 'rating' | 'reviews';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface SearchTaskInput {
    query: string;
    location?: string;
    maxResults?: number;
}

export interface ActorInput {
    // Search
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    queries?: string[];
    locations?: string[];
    maxResultsPerQuery?: number;
    sortBy?: SortOrder;

    // Provider details
    enableProviderDetails?: boolean;
    providerUrls?: string[];

    // Lookups by identifier
    npiNumbers?: string[];

    // Lead details
    enableLeadDetails?: boolean;

    // Output & limits
    maxItems?: number;
    language?: string;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface NormalizedInput {
    enableSearch: boolean;
    searchTasks: SearchTaskInput[];
    maxResultsPerQuery: number;
    enableProviderDetails: boolean;
    providerUrls: string[];
    npiNumbers: string[];
    enableLeadDetails: boolean;
    maxItems: number;
    language: string;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface OfficeLocation {
    name?: string;
    address?: string;
    city?: string;
    state?: string;
    zipCode?: string;
    fullAddress?: string;
    phone?: string;
    fax?: string;
    isPrimary?: boolean;
    latitude?: number;
    longitude?: number;
}

export interface BoardCertification {
    board: string;
    specialty: string;
    year?: string;
}

export interface ProviderRecord {
    featureType: 'search' | 'provider' | 'lookup';

    // Core identification
    providerId: string | null;
    providerUrl: string | null;
    name: string | null;
    nameSlug: string | null;
    prefix: string | null;
    suffix: string | null;

    // Professional details
    specialty: string | null;
    subspecialties: string[];
    gender: string | null;
    npiNumber: string | null;
    yearsExperience: number | null;
    languages: string[];
    boardCertifications: BoardCertification[];
    hospitalAffiliations: string[];
    insurancePlans: string[];
    conditionsTreated: string[];
    proceduresPerformed: string[];
    telehealthAvailable: boolean | null;
    acceptingNewPatients: boolean | null;
    awards: string[];

    // Ratings
    overallRating: number | null;
    reviewCount: number | null;

    // Location
    location: string | null;
    locations: OfficeLocation[];

    // Contact details (enableLeadDetails)
    phone: string | null;
    phones: string[];
    fax: string | null;
    website: string | null;
    email: string | null;
    emails: string[];
    socials: string[];
    linkedinUrl: string | null;
    facebookUrl: string | null;
    instagramUrl: string | null;
    twitterUrl: string | null;
    leadDetailsComplete: boolean | null;

    // Search context
    searchQuery: string | null;
    searchLocation: string | null;
    searchTaskIndex: number | null;
    searchTaskLabel: string | null;
    position: number | null;

    // Metadata
    scrapedAt: string;
}

export type DatasetRecord = ProviderRecord;

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunContext {
    /** Returns false when the run should stop (spending limit / cap reached). */
    pushData: (record: DatasetRecord) => Promise<boolean>;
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

export interface RunSummary {
    totalPushed: number;
    requestsMade: number;
    spendingLimitReached: boolean;
    stoppedReason: 'completed' | 'max_items' | 'spending_limit' | 'free_tier_limit' | 'free_tier_blocked';
    paywall: PaywallSummary;
    errors: string[];
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

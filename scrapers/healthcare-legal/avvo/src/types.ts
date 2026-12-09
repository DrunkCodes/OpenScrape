// ============================================================================
// Avvo Actor Types
// ============================================================================

/** Practice area slugs used in directory URL patterns */
export type PracticeAreaSlug = string;

/** US State codes */
export type StateCode = string;

/** Webhook payload format */
export type WebhookFormat = 'json' | 'slack';

/** Feature tags written on every dataset row */
export type FeatureType = 'search' | 'profile' | 'scrape_by_url';

/** Proxy configuration resolved from env vars or the platform proxy setting */
export interface ProxyConfig {
    host: string;
    port: string;
    username: string;
    password: string;
    country: string;
    poolSize: number;
}

/** Session state for a sticky proxy slot */
export interface SessionState {
    sessionId: string;
    cookies: Record<string, string>;
    lastRequestTime: number;
}

/** One search task from the input UI */
export interface SearchTaskInput {
    practiceArea: string;
    location: string;
    lawyersPerTask?: number;
}

/** Actor input (raw, as read from the platform) */
export interface ActorInput {
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    lawyersPerTask?: number;
    maxDepthPerTask?: number;
    minRating?: number;

    enableLeadDetails?: boolean;
    crawlFirmSites?: boolean;

    enableProfileUrls?: boolean;
    profileUrls?: string[];

    maxItems?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: {
        useApifyProxy?: boolean;
        apifyProxyGroups?: string[];
        apifyProxyCountry?: string;
        proxyUrls?: string[];
    };
}

/** Normalized input with all defaults resolved */
export interface NormalizedInput {
    enableSearch: boolean;
    searchTasks: SearchTaskInput[];
    lawyersPerTask: number;
    maxDepthPerTask: number;
    minRating: number | null;

    enableLeadDetails: boolean;
    crawlFirmSites: boolean;

    enableProfileUrls: boolean;
    profileUrls: string[];

    maxItems: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
    /** Optional state hint attached to every search task (internal). */
    stateHint?: string;
}

/** Flat lawyer row pushed to the dataset */
export interface LawyerRecord {
    featureType: FeatureType;
    type: 'attorney' | 'lawyer' | 'firm';
    name: string | null;
    profileUrl: string | null;
    avvoId?: string | null;
    phone?: string | null;
    website?: string | null;
    email?: string | null;
    socials?: string[];
    practiceAreas?: string[];
    specialties?: string[];
    city?: string | null;
    state?: string | null;
    location?: string | null;
    rating?: number | null;
    reviewCount?: number | null;
    avvoRating?: number | null;
    yearsExperience?: number | null;
    licensedSince?: number | null;
    firmName?: string | null;
    firmUrl?: string | null;
    imageUrl?: string | null;
    searchPracticeArea?: string | null;
    searchLocation?: string | null;
    leadDetails?: LeadDetailsStatus;
    scrapedAt: string;
    enriched?: boolean;
    source?: string | null;
}

/** Why lead details are present or missing on a row (outcome only — no method names) */
export interface LeadDetailsStatus {
    status: 'complete' | 'partial' | 'none';
    reason?: string;
}

/** Run summary persisted to key-value storage as OUTPUT */
export interface RunSummary {
    features: string[];
    searchTasks: number;
    profileUrls: number;
    totalPushed: number;
    withPhone: number;
    withEmail: number;
    withWebsite: number;
    spendingLimitReached: boolean;
    errors: string[];
    paywall: {
        detected: boolean;
        isPaying: boolean;
        pricingTier: string | null;
        limited: boolean;
        blocked: boolean;
        freeTierMaxItems: number | null;
    };
}

/** Run context passed to features */
export interface RunContext {
    pushData: (record: LawyerRecord) => Promise<boolean>;
    log: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    };
}

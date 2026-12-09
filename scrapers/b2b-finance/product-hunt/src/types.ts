/**
 * Product Hunt Real-Time Data — type definitions.
 */

export type FeatureType = 'top_launch' | 'keyword_search' | 'category' | 'product_details';

export type WebhookFormat = 'json' | 'slack';

/** Apify proxy configuration from the input UI. */
export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    // Collection modes (each with its own cap)
    enableTopLaunches?: boolean;
    topLaunchesMaxResults?: number;
    enableSearch?: boolean;
    searchKeywords?: string[];
    searchMaxResults?: number;
    enableCategoryBrowse?: boolean;
    categories?: string[];
    categoryMaxResults?: number;
    enableProductUrls?: boolean;
    productUrls?: string[];

    // Enrichment
    enableProductDetails?: boolean;
    enableLeadDetails?: boolean;

    // Webhooks
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;

    // Connection
    proxyConfiguration?: ProxyConfigurationInput;
}

/** Fully normalized input handed to the feature runners. */
export interface NormalizedInput {
    enableTopLaunches: boolean;
    topLaunchesMaxResults: number;
    enableSearch: boolean;
    searchKeywords: string[];
    searchMaxResults: number;
    enableCategoryBrowse: boolean;
    categories: string[];
    categoryMaxResults: number;
    enableProductUrls: boolean;
    productUrls: string[];

    enableProductDetails: boolean;
    enableLeadDetails: boolean;

    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

/** Social profile URLs discovered for a product (null when absent). */
export interface SocialProfiles {
    twitter: string | null;
    linkedin: string | null;
    github: string | null;
    facebook: string | null;
    instagram: string | null;
    youtube: string | null;
}

/** Lead contact details added when Enable lead details is on. */
export interface LeadContact {
    makerName: string | null;
    makerHeadline: string | null;
    makerUsername: string | null;
    makerProfileUrl: string | null;
    email: string | null;
    phone: string | null;
    socials: SocialProfiles;
    websiteUrl: string | null;
    leadFound: boolean;
}

/** One launch record — flat, stable field names across runs. */
export interface LaunchRecord {
    featureType: FeatureType;
    source: string;
    scrapedAt: string;

    postId: string | null;
    productName: string | null;
    tagline: string | null;
    productUrl: string | null;
    websiteUrl: string | null;

    description: string | null;
    topics: string[];
    upvotes: number | null;
    commentsCount: number | null;
    rating: number | null;
    reviewCount: number | null;
    featuredAt: string | null;
    publishedAt: string | null;
    authorName: string | null;

    logoUrl: string | null;
    screenshotUrls: string[];

    lead: LeadContact | null;
    searchKeyword?: string | null;
    searchCategory?: string | null;
}

export type DatasetRecord = LaunchRecord;

/** Run context handed to features. pushData returns false when the run should stop. */
export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    };
}

export interface RunActorResult {
    totalPushed: number;
    enabledFeatures: string[];
    errors: string[];
    spendingLimitReached: boolean;
    paywall: PaywallSummary;
    finishedAt: string;
}

export interface PaywallSummary {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    blocked: boolean;
    limited: boolean;
    mode: string;
    freeTierMaxItems: number | null;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

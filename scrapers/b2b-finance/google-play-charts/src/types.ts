export type FeatureType =
    | 'app_search'
    | 'top_charts'
    | 'app_details'
    | 'developer_apps'
    | 'similar_apps'
    | 'app_reviews'
    | 'scrape_by_url';

export type WebhookFormat = 'json' | 'slack';

export type ChartCollection = 'top_free' | 'top_paid' | 'top_grossing';

export type ReviewsSort = 'most_helpful' | 'newest' | 'highest' | 'lowest';

export interface ActorInput {
    country?: string;
    language?: string;

    enableAppSearch?: boolean;
    enableTopCharts?: boolean;
    enableAppDetails?: boolean;
    enableDeveloperApps?: boolean;
    enableSimilarApps?: boolean;
    enableReviews?: boolean;
    enableScrapeByUrl?: boolean;

    searchQueries?: string[];
    searchQuery?: string;
    searchMaxResults?: number;
    searchFetchFullDetails?: boolean;

    chartCollections?: ChartCollection[];
    chartCategory?: string;
    chartsMaxResults?: number;
    chartsFetchFullDetails?: boolean;

    appUrls?: string[];
    appIds?: string[];

    developerIds?: string[];
    developerUrls?: string[];
    developerMaxApps?: number;

    similarAppIds?: string[];
    similarAppUrls?: string[];
    similarMaxResults?: number;

    reviewAppIds?: string[];
    reviewUrls?: string[];
    reviewsMaxPerApp?: number;
    reviewsSort?: ReviewsSort;

    scrapeUrls?: string[];

    webhookUrl?: string;
    webhookFormat?: WebhookFormat;

    proxyConfiguration?: Record<string, unknown>;
}

export interface PaywallInfo {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
}

export interface RunActorResult {
    totalPushed: number;
    spendingLimitReached: boolean;
    paywall: PaywallInfo;
}

export interface BaseRecord {
    featureType: FeatureType;
    scrapedAt: string;
    url: string;
}

/* ── Shared app fields ─────────────────────────────────────── */

export interface AppCore {
    appId: string | null;
    appUrl: string;
    title: string | null;
    developer: string | null;
    developerId: string | null;
    developerUrl: string | null;
    iconUrl: string | null;
    rating: number | null;
    ratingsCount: number | null;
    installs: string | null;
    installsMin: number | null;
    price: number | null;
    priceText: string | null;
    currency: string | null;
    isFree: boolean | null;
    category: string | null;
    contentRating: string | null;
}

export interface AppSearchRecord extends BaseRecord, AppCore {
    featureType: 'app_search';
    description: string | null;
    screenshotUrls: string[];
    updatedOn: string | null;
    version: string | null;
    whatsNew: string | null;
    position: number;
    detailsFetched: boolean;
}

export interface TopChartsRecord extends BaseRecord, AppCore {
    featureType: 'top_charts';
    chartName: string | null;
    chartRank: number | null;
    description: string | null;
    screenshotUrls: string[];
    updatedOn: string | null;
    version: string | null;
    position: number;
    detailsFetched: boolean;
}

export interface AppDetailsRecord extends BaseRecord, AppCore {
    featureType: 'app_details';
    description: string | null;
    shortDescription: string | null;
    screenshotUrls: string[];
    videoUrl: string | null;
    updatedOn: string | null;
    releasedOn: string | null;
    version: string | null;
    size: string | null;
    requiresAndroid: string | null;
    whatsNew: string | null;
    editorsChoice: boolean | null;
    containsAds: boolean | null;
    inAppPurchases: string | null;
    developerEmail: string | null;
    developerWebsite: string | null;
    privacyPolicyUrl: string | null;
    reviewsCount: number | null;
    ratingsHistogram: number[] | null;
}

export interface DeveloperAppsRecord extends BaseRecord, AppCore {
    featureType: 'developer_apps';
    developerQuery: string;
    description: string | null;
    position: number;
}

export interface SimilarAppsRecord extends BaseRecord, AppCore {
    featureType: 'similar_apps';
    similarToAppId: string;
    description: string | null;
    position: number;
}

export interface ReviewRecord extends BaseRecord {
    featureType: 'app_reviews';
    appId: string;
    appUrl: string;
    appTitle: string | null;
    author: string | null;
    authorAvatarUrl: string | null;
    rating: number | null;
    title: string | null;
    text: string | null;
    reviewDate: string | null;
    helpfulCount: number | null;
    appVersion: string | null;
    developerReply: string | null;
    developerReplyDate: string | null;
    position: number;
}

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    appId: string | null;
    title: string | null;
    rating: number | null;
    installs: string | null;
    developer: string | null;
    data: Record<string, unknown>;
}

export type DatasetRecord =
    | AppSearchRecord
    | TopChartsRecord
    | AppDetailsRecord
    | DeveloperAppsRecord
    | SimilarAppsRecord
    | ReviewRecord
    | UrlScrapeRecord;

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
}

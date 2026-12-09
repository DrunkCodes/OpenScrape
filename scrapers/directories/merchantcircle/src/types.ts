export type FeatureType =
    | 'business_search'
    | 'business_details'
    | 'review'
    | 'scrape_by_url';

export type WebhookFormat = 'json' | 'slack';

export interface SearchTask {
    keyword: string;
    location: string;
}

export interface ActorInput {
    country?: string;

    enableBusinessSearch?: boolean;
    enableBusinessDetails?: boolean;
    enableReviews?: boolean;
    enableScrapeByUrl?: boolean;

    searchTasks?: SearchTask[];
    searchKeywords?: string[];
    searchLocation?: string;
    searchMaxResults?: number;
    searchFetchLeadDetails?: boolean;
    discoverEmails?: boolean;

    businessUrls?: string[];

    reviewBusinessUrls?: string[];
    reviewsMaxPerBusiness?: number;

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

export interface BusinessSearchRecord extends BaseRecord {
    featureType: 'business_search';
    business_id: string | null;
    business_url: string;
    business_name: string | null;
    phone: string | null;
    website: string | null;
    email: string | null;
    street_address: string | null;
    city: string | null;
    region: string | null;
    postal_code: string | null;
    full_address: string | null;
    latitude: number | null;
    longitude: number | null;
    categories: string[];
    about: string | null;
    hours: Record<string, string> | null;
    rating: number | null;
    review_count: number | null;
    logo_url: string | null;
    image_urls: string[];
    position: number;
    detailsFetched: boolean;
}

export interface BusinessDetailsRecord extends BaseRecord {
    featureType: 'business_details';
    business_id: string | null;
    business_url: string;
    business_name: string | null;
    phone: string | null;
    website: string | null;
    email: string | null;
    street_address: string | null;
    city: string | null;
    region: string | null;
    postal_code: string | null;
    full_address: string | null;
    latitude: number | null;
    longitude: number | null;
    categories: string[];
    about: string | null;
    hours: Record<string, string> | null;
    rating: number | null;
    review_count: number | null;
    logo_url: string | null;
    image_urls: string[];
}

export interface ReviewRecord extends BaseRecord {
    featureType: 'review';
    business_id: string | null;
    business_url: string;
    business_name: string | null;
    reviewer_name: string | null;
    review_rating: number | null;
    review_date: string | null;
    review_text: string | null;
    position: number;
}

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    business_id: string | null;
    business_name: string | null;
    phone: string | null;
    data: Record<string, unknown>;
}

export type DatasetRecord =
    | BusinessSearchRecord
    | BusinessDetailsRecord
    | ReviewRecord
    | UrlScrapeRecord;

export interface RunLogger {
    (message: string): void;
}

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
}

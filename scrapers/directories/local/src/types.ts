export type FeatureType =
    | 'category_search'
    | 'category_details'
    | 'review'
    | 'scrape_by_url';

export type WebhookFormat = 'json' | 'slack';

export interface ActorInput {
    country?: string;

    enableCategorySearch?: boolean;
    enableCategoryDetails?: boolean;
    enableReviews?: boolean;
    enableScrapeByUrl?: boolean;

    searchKeywords?: string[];
    searchMaxResults?: number;
    searchFetchFullDetails?: boolean;

    categoryUrls?: string[];

    reviewUrls?: string[];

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

export interface CategorySearchRecord extends BaseRecord {
    featureType: 'category_search';
    keyword: string | null;
    title: string | null;
    page_url: string;
    page_type: string | null;
    category: string | null;
    product_name: string | null;
    excerpt: string | null;
    score: number | null;
    image_url: string | null;
    sections: string[];
    published_at: string | null;
    updated_at: string | null;
    position: number;
    detailsFetched: boolean;
}

export interface CategoryDetailsRecord extends BaseRecord {
    featureType: 'category_details';
    category: string | null;
    category_url: string;
    product_name: string | null;
    tagline: string | null;
    score: number | null;
    score_label: string | null;
    vendor_url: string | null;
    image_url: string | null;
    position: number;
}

export interface ReviewRecord extends BaseRecord {
    featureType: 'review';
    category: string | null;
    product_name: string | null;
    title: string | null;
    excerpt: string | null;
    sections: string[];
    published_at: string | null;
    updated_at: string | null;
    image_url: string | null;
    content_snippet: string | null;
}

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    title: string | null;
    product_name: string | null;
    data: Record<string, unknown>;
}

export type DatasetRecord =
    | CategorySearchRecord
    | CategoryDetailsRecord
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

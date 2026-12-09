/**
 * Shopify Real-Time Data Scraper — Type Definitions
 */

import type { CatalogProduct } from './utils/catalogIntel.js';
export type { CatalogProduct };

export type FeatureType = 'directory' | 'keyword_search' | 'store_details';
export type WebhookFormat = 'json' | 'slack';

/** One search task input */
export interface SearchTaskInput {
    niche?: string;
    keyword?: string;
    country?: string;
    maxResults?: number;
}

/** Raw actor input from Apify */
export interface ActorInput {
    // Mode toggles
    enableDirectoryBrowse?: boolean;
    enableKeywordSearch?: boolean;
    enableStoreDetails?: boolean;

    // Search tasks
    searchTasks?: SearchTaskInput[];

    // Simple / flat query inputs
    niches?: string[];
    keywords?: string[];
    country?: string;

    // Direct store URLs for store details
    storeUrls?: string[];

    // Lead details enrichment toggle
    enableLeadDetails?: boolean;
    enrichSocials?: boolean;
    enrichContact?: boolean;
    enrichThemeApps?: boolean;
    enrichCatalogIntel?: boolean;

    // Limits
    maxResultsPerTask?: number;
    /**
     * @deprecated The run total is derived from `searchTasks[].maxResults` plus
     * one per `storeUrls` entry, so this field is ignored.
     */
    maxItems?: number;

    // Webhooks
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;

    // Proxy
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

/** Fully normalized actor input */
export interface NormalizedInput {
    enableDirectoryBrowse: boolean;
    enableKeywordSearch: boolean;
    enableStoreDetails: boolean;

    searchTasks: Required<SearchTaskInput>[];
    storeUrls: string[];

    enableLeadDetails: boolean;
    enrichSocials: boolean;
    enrichContact: boolean;
    enrichThemeApps: boolean;
    enrichCatalogIntel: boolean;

    maxResultsPerTask: number;
    maxItems: number;

    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface SocialLinks {
    instagram?: string;
    facebook?: string;
    tiktok?: string;
    twitter?: string;
    youtube?: string;
    linkedin?: string;
    pinterest?: string;
}

export interface ContactInfo {
    email?: string;
    phone?: string;
}

/** Base shopify store extracted from directory / discovery */
export interface ShopifyStore {
    storeName: string;
    storeUrl: string;
    description?: string;
    category?: string;
    tags?: string[];
    country?: string;
    productsCount?: number;
    avgPrice?: string;
    socials?: SocialLinks;
    contact?: ContactInfo;
    theme?: string;
    apps?: string[];
    scrapedAt: string;
}

/** Enriched shopify store with flat lead details */
export interface EnrichedShopifyStore extends ShopifyStore {
    name?: string;
    email?: string;
    emails?: string[];
    phone?: string;
    phones?: string[];
    instagram?: string;
    facebook?: string;
    tiktok?: string;
    twitter?: string;
    youtube?: string;
    linkedin?: string;
    pinterest?: string;
    theme?: string;
    apps?: string[];
    leadDetailsComplete?: boolean;
    searchTaskLabel?: string;
    [key: string]: unknown;
}

/** Full record stored in Apify dataset */
export interface DatasetRecord {
    featureType: FeatureType;
    name: string;
    storeName: string;
    storeUrl: string;
    description: string | null;
    category: string | null;
    tags: string[];
    country: string | null;
    productsCount: number | null;
    avgPrice: string | null;

    // Flat lead fields
    email: string | null;
    emails: string[];
    phone: string | null;
    phones: string[];

    // Social links
    instagram: string | null;
    facebook: string | null;
    tiktok: string | null;
    twitter: string | null;
    youtube: string | null;
    linkedin: string | null;
    pinterest: string | null;

    // Technology stack
    theme: string | null;
    apps: string[];

    // Structured catalog intelligence (present when catalog enrichment runs)
    isShopify: boolean | null;
    currency: string | null;
    trueProductsCount: number | null;
    trueCollectionsCount: number | null;
    priceMin: number | null;
    priceMax: number | null;
    priceAvg: number | null;
    compareAtRate: number | null;
    avgDiscountPct: number | null;
    outOfStockRate: number | null;
    newArrivals30d: number | null;
    catalogComplete: boolean;
    bestSellers: CatalogProduct[];
    newArrivals: CatalogProduct[];
    topDiscounts: CatalogProduct[];
    catalogIntelComplete: boolean;

    leadDetailsComplete: boolean;
    searchTaskLabel: string | null;
    scrapedAt: string;
}

export type RunLogger = {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
};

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

export interface RunSummary {
    totalPushed: number;
    spendingLimitReached: boolean;
    stoppedReason: StoppedReason;
    paywall: PaywallSummary;
    errors: string[];
}

export interface ProxyEnvConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
    poolSize?: number;
}

/** Extra options that only exist for local runs (never sent to the platform). */
export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

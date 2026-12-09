export type FeatureType =
    | 'product_search'
    | 'category_browse'
    | 'reviews'
    | 'scrape_by_url';

export type WebhookFormat = 'json' | 'slack';

export interface SearchTaskInput {
    query?: string;
    maxResults?: number;
}

export interface ActorInput {
    // Product search (primary discovery)
    enableProductSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    /** Legacy flat key still accepted for single-task runs. */
    searchKeyword?: string;
    searchKeywords?: string[];
    searchMaxResults?: number;
    /** Enrich each search card in place with the full product profile. */
    searchFetchFullDetails?: boolean;

    // Category browse
    enableCategoryBrowse?: boolean;
    categories?: string[];
    categoryMaxResults?: number;

    // Reviews
    enableReviews?: boolean;
    reviewProducts?: string[];
    maxReviewsPerProduct?: number;

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Global
    maxItems?: number;
    concurrency?: number;
    country?: string;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: Record<string, unknown>;
}

export interface NormalizedSearchTask {
    taskIndex: number;
    label: string;
    query: string;
    maxResults: number;
}

export interface NormalizedInput extends Omit<ActorInput, 'searchTasks' | 'searchKeywords' | 'webhookUrl' | 'webhookFormat'> {
    enableProductSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    searchMaxResults: number;
    searchFetchFullDetails: boolean;
    enableCategoryBrowse: boolean;
    categories: string[];
    categoryMaxResults: number;
    enableReviews: boolean;
    reviewProducts: string[];
    maxReviewsPerProduct: number;
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    maxItems: number;
    concurrency: number;
    country: string;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface BaseRecord {
    featureType: FeatureType;
    scrapedAt: string;
    url: string;
}

/**
 * One SaaS product on G2. Search rows carry the fast card fields; when
 * "Enrich with full product details" is on, the same row is filled in place
 * (detailsFetched = true) — never a second row, never dropped.
 */
export interface ProductRecord extends BaseRecord {
    featureType: 'product_search' | 'category_browse' | 'scrape_by_url';
    product_id: string | null;
    product_slug: string | null;
    product_url: string;
    product_name: string | null;
    tagline: string | null;
    description: string | null;

    /* ── Company / vendor ─────────────────────────────────── */
    vendor_name: string | null;
    website: string | null;
    company_name: string | null;
    company_size: string | null;
    headquarters: string | null;
    founded: string | null;

    /* ── Catalog placement ────────────────────────────────── */
    category: string | null;
    category_url: string | null;
    categories: string[];
    subcategory: string | null;

    /* ── Ratings ──────────────────────────────────────────── */
    rating: number | null;
    star_rating: number | null;
    review_count: number | null;

    /* ── Commercials ──────────────────────────────────────── */
    pricing_model: string | null;
    starting_price: number | null;
    free_trial: boolean | null;
    has_free_version: boolean | null;

    /* ── Alternatives ─────────────────────────────────────── */
    alternatives: string[];
    alternative_urls: string[];

    /* ── Enrichment ───────────────────────────────────────── */
    details_fetched: boolean;
    image_url: string | null;
    search_query?: string | null;
    search_task_index?: number | null;
    position?: number | null;
}

export interface ReviewRecord extends BaseRecord {
    featureType: 'reviews';
    review_id: string | null;
    product_slug: string | null;
    product_name: string | null;
    product_url: string | null;
    rating: number | null;
    title: string | null;
    body: string | null;
    author: string | null;
    author_title: string | null;
    company_size: string | null;
    industry: string | null;
    date: string | null;
    verified: boolean | null;
    helpful_count: number | null;
    position?: number | null;
}

export type DatasetRecord = ProductRecord | ReviewRecord;

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

/** Transparency record for the free-tier gate (exposed in run output). */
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
    productsPushed: number;
    reviewsPushed: number;
    tasksRequested: number;
    tasksCompleted: number;
    detailsEnabled: boolean;
    errors: string[];
    spendingLimitReached: boolean;
    paywall: PaywallInfo;
}

export interface RunContext {
    /**
     * Returns false only when the run must stop (spending limit / max items).
     * Duplicate keys return true (skip write, keep going).
     */
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: RunLogger;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

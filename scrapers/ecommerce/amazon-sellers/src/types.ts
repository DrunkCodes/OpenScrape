export type AmazonCountryCode =
    | 'US' | 'AU' | 'BR' | 'CA' | 'CN' | 'FR' | 'DE' | 'IN' | 'IT' | 'MX'
    | 'NL' | 'SG' | 'ES' | 'TR' | 'AE' | 'GB' | 'JP' | 'SA' | 'PL' | 'SE'
    | 'BE' | 'EG' | 'ZA' | 'IE';

/** Where the products come from. */
export type SourceMode =
    /** Keyword search with pagination. */
    | 'keyword'
    /** Category best sellers. */
    | 'bestsellers'
    /** Category new releases. */
    | 'new-releases'
    /** Category movers & shakers (trending). */
    | 'movers-shakers'
    /** Crawl an arbitrary category/search URL. */
    | 'category-url';

export interface ProxyConfig {
    login: string;
    password: string;
    host: string;
    port: number;
}

export interface ScraperInput {
    source: SourceMode;
    /** Keyword(s) for `keyword` source. */
    keywords?: string[];
    keyword?: string;
    /** Category path/URL for category-based sources (e.g. "fashion", "sports-intl-aps" or a full amazon URL). */
    category?: string;
    /** Direct product URLs/ASINs (optional; skips the product discovery stage). */
    asins?: string[];
    country: AmazonCountryCode;
    /** Target number of unique sellers. */
    maxSellers: number;
    /** Max search/category pages to walk. */
    maxPages: number;
    /** Max offers (sellers) collected per product from the offers listing. */
    maxOffersPerProduct: number;
    /** Parallel network tasks. */
    concurrency: number;
    /** Visit seller websites to find emails when the seller page has none. */
    harvestWebsiteEmails: boolean;
    /** Max website pages checked per seller when harvesting emails. */
    websiteEmailMaxPages: number;
    /** Fetch each seller's total listing count (one extra step per seller). */
    countProducts: boolean;
}

export interface ProductHit {
    asin: string;
    title: string | null;
    price: number | null;
    rating: number | null;
    reviewCount: number | null;
    url: string;
    position: number;
    sourceMode: SourceMode;
    keyword?: string;
    category?: string;
}

export interface OfferHit {
    sellerId: string;
    asin: string;
    price: number | null;
    condition: string | null;
    isBuyBox: boolean;
}

export interface SellerRecord {
    sellerId: string;
    country: AmazonCountryCode;
    sellerUrl: string;
    sellerName: string | null;
    businessName: string | null;
    businessAddress: string | null;
    phone: string | null;
    /** Emails found on the marketplace seller profile page. */
    emails: string[];
    /** Seller's own website, if listed/linked. */
    website: string | null;
    /** Emails harvested from the seller's website. */
    websiteEmails: string[];
    /** emails + websiteEmails merged & deduped. */
    allEmails: string[];
    positiveFeedbackPercent: number | null;
    feedbackCount30d: number | null;
    feedbackCount90d: number | null;
    feedbackCount12m: number | null;
    ratingsCount: number | null;
    /** Total listings in the seller's catalog (null when not fetched). */
    productCount: number | null;
    products: Array<{ asin: string; title: string | null; price: number | null }>;
    foundVia: string;
    status: 'ok' | 'not_found' | 'error';
    notes: string | null;
    scrapedAt: string;
}

/** Flat dataset row pushed to the Apify dataset for every seller. */
export interface DatasetRecord {
    sellerId: string;
    country: AmazonCountryCode;
    sellerUrl: string;
    sellerName: string | null;
    businessName: string | null;
    businessAddress: string | null;
    phone: string | null;
    emails: string[];
    website: string | null;
    websiteEmails: string[];
    positiveFeedbackPercent: number | null;
    feedbackCount30d: number | null;
    feedbackCount90d: number | null;
    feedbackCount12m: number | null;
    ratingsCount: number | null;
    productCount: number | null;
    products: Array<{ asin: string; title: string | null; price: number | null }>;
    foundVia: string;
    status: SellerRecord['status'];
    notes: string | null;
    scrapedAt: string;
    position: number;
}

/** Where a run's results came from (summary keys). */
export type SourceType =
    | 'keyword'
    | 'bestsellers'
    | 'new-releases'
    | 'movers-shakers'
    | 'category-url'
    | 'seller-list'
    | 'product-links';

export type WebhookFormat = 'json' | 'slack';

export interface ActorInput {
    // ── Keyword search (enabled by default) ──
    enableKeywordSearch?: boolean;
    keywords?: string | string[];
    maxSellersPerKeyword?: number;

    // ── Category rankings ──
    enableCategoryRankings?: boolean;
    rankListType?: 'bestsellers' | 'new-releases' | 'movers-shakers';
    category?: string;
    maxSellersPerCategory?: number;

    // ── Listing URLs ──
    enableListingUrls?: boolean;
    categoryUrls?: string[];
    maxSellersPerListing?: number;

    // ── Seller lists ──
    enableSellerList?: boolean;
    sellerUrls?: string[];
    sellerIds?: string[];

    // ── Product links ──
    enableProductLinks?: boolean;
    productUrls?: string[];
    maxOffersPerProduct?: number;

    // ── Shared ──
    country?: string;
    maxDepth?: number;
    enableLeadDetails?: boolean;
    includeEmailsFromWebsites?: boolean;
    concurrency?: number;
    retries?: number;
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

export interface NormalizedInput {
    keywordSearch: { enabled: boolean; keywords: string[]; maxSellers: number };
    categoryRankings: {
        enabled: boolean;
        rankList: 'bestsellers' | 'new-releases' | 'movers-shakers';
        category: string | null;
        maxSellers: number;
    };
    listingUrls: { enabled: boolean; urls: string[]; maxSellers: number };
    sellerList: { enabled: boolean; sellerIds: string[] };
    // note: sellerUrls from input are merged into sellerIds during normalization
    productLinks: { enabled: boolean; asins: string[]; maxOffersPerProduct: number };
    country: AmazonCountryCode;
    maxDepth: number;
    enableLeadDetails: boolean;
    includeEmailsFromWebsites: boolean;
    concurrency: number;
    retries: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface RunSummary {
    enabledSources: string[];
    sourceCounts: Record<string, number>;
    country: AmazonCountryCode;
    sellersExported: number;
    sellersWithEmail: number;
    sellersWithPhone: number;
    productsDiscovered: number;
    paywall: {
        detected: boolean;
        isPaying: boolean;
        pricingTier: string | null;
        limited: boolean;
        blocked: boolean;
        freeTierMaxItems: number | null;
    };
    spendingLimitReached: boolean;
    errors: string[];
}

export interface RunContext {
    pushData: (record: DatasetRecord) => Promise<boolean | void>;
    log: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    };
}

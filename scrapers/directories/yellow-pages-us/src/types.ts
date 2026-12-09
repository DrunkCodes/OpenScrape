export type FeatureType =
    | 'business_search'
    | 'business_details'
    | 'business_reviews'
    | 'scrape_by_url';

export type WebhookFormat = 'json' | 'slack';

export interface ActorInput {
    /* ── Business Search (primary feature) ────────────────────── */
    enableBusinessSearch?: boolean;
    searchTerms?: string[];
    searchLocations?: string[];
    searchMaxResults?: number;
    searchIncludeSponsored?: boolean;
    searchFetchFullDetails?: boolean;

    /* ── Lead details enrich (adds contact data in place) ─────── */
    enrichLeadDetails?: boolean;
    leadDetailsSiteLookups?: number;

    /* ── Business Details ─────────────────────────────────────── */
    enableBusinessDetails?: boolean;
    businessUrls?: string[];

    /* ── Reviews & Ratings ────────────────────────────────────── */
    enableReviews?: boolean;
    reviewBusinessUrls?: string[];
    maxReviewsPerBusiness?: number;

    /* ── Scrape By URL ────────────────────────────────────────── */
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    /* ── Delivery ─────────────────────────────────────────────── */
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;

    /* ── Connection ───────────────────────────────────────────── */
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

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
}

export interface BusinessRecord {
    featureType: FeatureType;
    scrapedAt: string;
    /** Canonical business page URL. */
    url: string;

    /* ── Identity ─────────────────────────────────────────────── */
    business_id: string | null;
    business_name: string | null;
    categories: string[];
    primary_category: string | null;

    /* ── Contact ──────────────────────────────────────────────── */
    phone: string | null;
    extra_phones: string[];
    website: string | null;
    website_domain: string | null;
    emails: string[];
    email: string | null;

    /* ── Location ─────────────────────────────────────────────── */
    street_address: string | null;
    city: string | null;
    state: string | null;
    postal_code: string | null;
    country: string | null;
    address_full: string | null;
    latitude: number | null;
    longitude: number | null;

    /* ── Signals ──────────────────────────────────────────────── */
    rating: number | null;
    review_count: number | null;
    years_in_business: number | null;
    claimed: boolean | null;
    open_status: string | null;
    hours: Record<string, string> | null;
    payments: string[];

    /* ── Profile ──────────────────────────────────────────────── */
    description: string | null;
    social_links: Record<string, string>;
    social_urls: string[];

    /* ── Provenance ───────────────────────────────────────────── */
    sponsored: boolean;
    position: number | null;
    search_term: string | null;
    search_location: string | null;
    page: number | null;
    detailsFetched: boolean;
    leadEnriched: boolean;
}

export interface BusinessReviewRecord {
    featureType: 'business_reviews';
    scrapedAt: string;
    url: string;
    business_id: string | null;
    business_name: string | null;

    review_id: string | null;
    author: string | null;
    rating: number | null;
    date: string | null;
    text: string | null;
    provider: string | null;
    helpful_count: number | null;
    position: number;
}

export type DatasetRecord = BusinessRecord | BusinessReviewRecord;

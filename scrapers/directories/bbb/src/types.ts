export type WebhookFormat = 'json' | 'slack';

export type FeatureType = 'business_search' | 'business_details' | 'reviews_complaints' | 'scrape_by_url';

export type MarketRegion = 'US' | 'CA';

export interface SearchTaskInput {
    /** Business type, trade, or any keyword, e.g. "plumbers", "roofing contractors". */
    keyword?: string;
    /** City + state / province, or a ZIP / postal code, e.g. "New York, NY", "90210". */
    location?: string;
    /** Max businesses to return for this task (1–200). */
    maxResults?: number;
}

export interface ActorInput {
    region?: MarketRegion;

    // 1. Business Search (default on)
    enableBusinessSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    searchMaxResults?: number;
    searchSort?: 'relevance' | 'distance' | 'rating' | 'a_to_z' | 'z_to_a';
    searchAccreditedOnly?: boolean;
    /** Enrich each search row in place with the full business profile. */
    searchFetchFullDetails?: boolean;

    // 2. Business Details
    enableBusinessDetails?: boolean;
    profileUrls?: string[];

    /** When a full profile is fetched, also look for emails on the business website. */
    discoverWebsiteEmails?: boolean;

    // 3. Reviews & Complaints
    enableReviewsComplaints?: boolean;
    reviewsMaxItems?: number;

    // 4. Scrape By URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Global
    maxItems?: number;
    delayBetweenRequestsMs?: number;
    concurrency?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: Record<string, unknown>;
}

export interface NormalizedSearchTask {
    taskIndex: number;
    label: string;
    keyword: string;
    location: string;
    maxResults: number;
}

export interface NormalizedInput extends Omit<ActorInput, 'searchTasks'> {
    region: MarketRegion;
    enableBusinessSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    searchMaxResults: number;
    searchAccreditedOnly: boolean;
    searchFetchFullDetails: boolean;
    discoverWebsiteEmails: boolean;
    enableBusinessDetails: boolean;
    profileUrls: string[];
    enableReviewsComplaints: boolean;
    reviewsMaxItems: number;
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    maxItems: number;
    delayBetweenRequestsMs: number;
    concurrency: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

/** One row per business. Features populate the fields they can; enrich merges into the same row. */
export interface BusinessRecord {
    [key: string]: unknown;

    featureType: FeatureType;
    scrapedAt: string;
    url: string;

    /** Identity */
    businessId: string | null;
    bbbId: string | null;
    bbbName: string | null;
    name: string | null;
    alternateNames: string[];

    /** Contact */
    phone: string | null;
    phoneNumbers: string[];
    website: string | null;
    websites: string[];
    email: string | null;
    emails: string[];
    socials: Record<string, string>;

    /** Location */
    street: string | null;
    addressLine2: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
    country: string | null;
    formattedAddress: string | null;
    latitude: number | null;
    longitude: number | null;

    /** Categorization */
    category: string | null;
    categories: string[];
    tobId: string | null;

    /** Trust signals */
    rating: string | null;
    accredited: boolean | null;
    accreditationStatus: string | null;
    accreditedSince: string | null;
    yearsInBusiness: number | null;
    outOfBusiness: boolean | null;

    /** Reputation */
    reviewsTotal: number | null;
    averageRating: number | null;
    complaintsTotal: number | null;
    complaintsClosedPast3Years: number | null;
    complaintsClosedPast12Months: number | null;

    /** Profile detail */
    description: string | null;
    typeOfEntity: string | null;
    bbbFileOpened: string | null;
    businessStart: string | null;
    incorporated: string | null;
    managementContacts: string[];
    logoUrl: string | null;

    /** Provenance */
    source: 'search' | 'profile';
    searchKeyword: string | null;
    searchLocation: string | null;
    searchTaskIndex: number | null;
    searchTaskLabel: string | null;
    position: number | null;
    detailsFetched: boolean;

    /** Reviews feature only — capped list of latest reviews. */
    latestReviews?: ReviewItem[];
}

export interface ReviewItem {
    reviewerName: string | null;
    rating: number | null;
    date: string | null;
    text: string | null;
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
    /** Reserve one dataset slot (and optional dedupe key) before collecting a record. */
    claim: (dedupeKey?: string) => Promise<'ok' | 'skip' | 'stop'>;
    /** Write a record that already holds a reserved slot. False = stop the run. */
    write: (record: BusinessRecord) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
}

export type DatasetRecord = BusinessRecord;

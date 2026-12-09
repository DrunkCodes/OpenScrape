export type WebhookFormat = 'json' | 'slack';

export interface SearchTaskInput {
    query: string;
    location?: string;
    placesPerQuery?: number;
    latitude?: number;
    longitude?: number;
    radiusMeters?: number;
}

export interface ActorInput {
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    placesPerQuery?: number;
    maxPagesPerQuery?: number;

    enableNearby?: boolean;
    nearbyCategories?: string[];
    nearbyLocation?: string;
    placesPerCategory?: number;

    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Lead details enrichment toggle (adds extra details, never filters records)
    enableLeadDetails?: boolean;
    fetchPlaceDetails?: boolean;
    fetchEmails?: boolean;

    language?: string;
    country?: string;
    maxItems?: number;
    maxConcurrency?: number;

    webhookUrl?: string;
    webhookFormat?: WebhookFormat;

    proxyConfiguration?: Record<string, unknown>;
}

export interface NormalizedSearchTask {
    taskIndex: number;
    query: string;
    location: string;
    label: string;
    placesPerQuery: number;
    latitude: number | null;
    longitude: number | null;
    radiusMeters: number | null;
    featureType: 'search' | 'nearby';
}

export interface NormalizedInput {
    enableSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    searchTaskCount: number;
    nearbyTaskCount: number;
    placesPerQuery: number;
    maxPagesPerQuery: number;

    enableNearby: boolean;
    nearbyCategories: string[];
    nearbyLocation: string;
    placesPerCategory: number;

    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    rejectedUrlCount: number;

    enableLeadDetails: boolean;
    fetchPlaceDetails: boolean;
    fetchEmails: boolean;

    language: string;
    country: string;
    maxItems: number;
    maxConcurrency: number;

    webhookUrl: string;
    webhookFormat: WebhookFormat;

    proxyConfiguration?: Record<string, unknown>;
}

export interface PlaceHours {
    day: string;
    open: string;
    close: string;
    isOpen24Hours?: boolean;
}

export interface PlaceReview {
    author?: string;
    rating?: number;
    text?: string;
    date?: string;
    url?: string;
}

export interface PlaceRecord {
    placeId: string;
    name: string;
    category: string;
    categories?: string[];
    address: string;
    street?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
    countryCode?: string;
    phone?: string;
    website?: string;
    latitude?: number;
    longitude?: number;
    rating?: number | null;
    ratingFormatted?: string;
    reviewCount?: number | null;
    ratingProvider?: string;
    priceDescription?: string;
    permanentlyClosed?: boolean;
    hours?: PlaceHours[];
    amenities?: string[];
    about?: string;
    reviews?: PlaceReview[];
    appleMapsUrl?: string;
    emails?: string[];
    socials?: string[];
    distanceMeters?: number | null;

    // Contactability and lead tags (users can filter on these in dataset/CRM without dropping rows)
    hasPhone: boolean;
    hasWebsite: boolean;
    hasEmail: boolean;
    hasHours: boolean;
    detailsFetched: boolean;
    leadDetailsEnriched: boolean;

    featureType: 'search' | 'nearby' | 'scrape_by_url';
    searchQuery?: string;
    searchLocation?: string;
}

export interface RunSummaryPaywall {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    mode: string;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
    freeTierMaxPlacesPerTask: number | null;
}

export interface RunSummary {
    features: string[];
    searchTasks: number;
    nearbyTasks: number;
    scrapeUrls: number;
    recordCount: number;
    scrapeUrlsResolved: number;
    radiusTasks: number;
    distanceFilteredCount: number;
    filteredOutCount: number;
    duplicateCount: number;
    detailsFetched: number;
    detailsFailed: number;
    emailsFound: number;
    pagesFetched: number;
    webhooksDelivered: number;
    webhooksFailed: number;
    errors: string[];
    spendingLimitReached: boolean;
    paywall: RunSummaryPaywall;
    startedAt: string;
    finishedAt: string;
    durationMs: number;
}

export interface RunLogger {
    info: (msg: string) => void;
    warning: (msg: string) => void;
    error: (msg: string) => void;
    debug?: (msg: string) => void;
}

export interface RunContext {
    pushData: (record: PlaceRecord) => Promise<boolean | void>;
    log: RunLogger;
}

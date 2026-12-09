export type WebhookFormat = 'json' | 'slack';

/** Result ordering accepted by the search feature. */
export type SearchSort = 'relevance' | 'distance' | 'rating';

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
    searchSort?: string;
    searchOpenNow?: boolean;

    enableNearby?: boolean;
    nearbyCategories?: string[];
    nearbyLocation?: string;
    placesPerCategory?: number;
    nearbyRadiusMeters?: number;

    fetchPlaceDetails?: boolean;
    enableReviews?: boolean;
    reviewsMaxPerPlace?: number;
    enableLeadDetails?: boolean;

    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    /** Optional per-user Foursquare developer access key. Never logged or exported. */
    foursquareApiKey?: string;

    country?: string;
    maxItems?: number;

    webhookUrl?: string;
    webhookFormat?: WebhookFormat;

    proxyConfiguration?: Record<string, unknown>;
}

export type FeatureType = 'search' | 'nearby' | 'scrape_by_url';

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
    searchSort: SearchSort;
    searchOpenNow: boolean;

    enableNearby: boolean;
    nearbyCategories: string[];
    nearbyLocation: string;
    placesPerCategory: number;
    nearbyRadiusMeters: number | null;

    fetchPlaceDetails: boolean;
    enableReviews: boolean;
    reviewsMaxPerPlace: number;
    enableLeadDetails: boolean;

    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    rejectedUrlCount: number;

    country: string;
    maxItems: number;

    webhookUrl: string;
    webhookFormat: WebhookFormat;

    proxyConfiguration?: Record<string, unknown>;
}

export interface PlaceHour {
    day: string;
    open: string;
    close: string;
}

export interface PlaceReview {
    author?: string | null;
    text?: string | null;
    date?: string | null;
    likes?: number | null;
    url?: string | null;
}

export interface PlaceRecord {
    placeId: string;
    name: string;
    category: string;
    categories?: string[];
    address?: string | null;
    street?: string | null;
    city?: string | null;
    state?: string | null;
    postalCode?: string | null;
    country?: string | null;
    countryCode?: string | null;
    phone?: string | null;
    website?: string | null;
    email?: string | null;
    emails?: string[] | null;
    socials?: string[] | null;
    socialProfiles?: Record<string, string> | null;
    latitude?: number | null;
    longitude?: number | null;
    rating?: number | null;
    ratingFormatted?: string | null;
    reviewCount?: number | null;
    price?: number | null;
    description?: string | null;
    hours?: PlaceHour[] | null;
    photos?: string[] | null;
    reviews?: PlaceReview[] | null;
    timezone?: string | null;
    distanceMeters?: number | null;
    foursquareUrl?: string | null;

    // Contactability tags — users can filter on these without any row ever being dropped.
    hasPhone: boolean;
    hasWebsite: boolean;
    hasEmail: boolean;
    hasHours: boolean;
    detailsFetched: boolean;
    leadDetailsEnriched: boolean;
    premiumFieldsAvailable?: boolean | null;

    featureType: FeatureType;
    searchQuery?: string | null;
    searchLocation?: string | null;
    collectedAt: string;
}

export type DatasetRecord = PlaceRecord;

export interface PaywallInfo {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
}

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunContext {
    /**
     * Stream one record. Returns false when the run must stop
     * (spending limit reached), true to keep going.
     */
    pushData: (record: PlaceRecord, dedupeKey?: string) => Promise<boolean>;
    log: RunLogger;
}

export interface RunActorResult {
    totalPushed: number;
    spendingLimitReached: boolean;
    paywall: PaywallInfo;
    features: string[];
    searchTasks: number;
    nearbyTasks: number;
    scrapeUrls: number;
    scrapeUrlsResolved: number;
    detailsFetched: number;
    detailsFailed: number;
    reviewsAdded: number;
    websitesChecked: number;
    emailsFound: number;
    duplicateCount: number;
    premiumFieldsAvailable: boolean | null;
    errors: string[];
    startedAt: string;
    finishedAt: string;
    durationMs: number;
}

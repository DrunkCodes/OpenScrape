/**
 * Core types for the MapQuest Real-Time Data Actor.
 */

/** Discriminator on every dataset row. */
export type FeatureType = 'search' | 'nearby' | 'scrape_by_url';

export type WebhookFormat = 'json' | 'slack';

/** Business categories available for nearby discovery. */
export type NearbyCategory =
    | 'restaurants'
    | 'hotels'
    | 'cafes'
    | 'bars'
    | 'gyms'
    | 'dentists'
    | 'doctors'
    | 'pharmacies'
    | 'gas_stations'
    | 'parking'
    | 'shopping'
    | 'beauty_salons'
    | 'auto_repair'
    | 'lawyers'
    | 'real_estate'
    | 'schools'
    | 'banks'
    | 'hospitals';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface SearchTaskInput {
    query: string;
    location?: string;
    placesPerQuery?: number;
    /** Optional exact centre. Required when `radiusMeters` is set. */
    latitude?: number;
    longitude?: number;
    /** Keep only businesses within this many metres of the centre. */
    radiusMeters?: number;
}

/** Raw Actor input from the Apify Console / API. */
export interface ActorInput {
    // Keyword search
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    placesPerQuery?: number;
    maxPagesPerQuery?: number;

    // Nearby discovery
    enableNearby?: boolean;
    nearbyCategories?: NearbyCategory[];
    nearbyLocation?: string;
    placesPerCategory?: number;

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Filters
    minRating?: number | null;
    requirePhone?: boolean;
    categoryFilter?: string;

    // Enrichment
    fetchPlaceDetails?: boolean;
    fetchEmails?: boolean;

    // Output & limits
    language?: string;
    country?: string;
    maxItems?: number;
    maxConcurrency?: number;
    requestDelayMs?: number;

    // Real-time delivery
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;

    // Connection
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface NormalizedSearchTask {
    taskIndex: number;
    featureType: FeatureType;
    label: string;
    query: string;
    location: string;
    latitude: number | null;
    longitude: number | null;
    zoom: number;
    placesPerQuery: number;
    /** Set when this task keeps only businesses inside a radius. */
    radiusMeters: number | null;
}

export interface NormalizedInput {
    searchTasks: NormalizedSearchTask[];
    searchTaskCount: number;
    nearbyTaskCount: number;
    /** MapQuest business links to scrape directly. */
    scrapeUrls: string[];
    /** Supplied links that were not usable MapQuest business URLs. */
    rejectedUrlCount: number;
    placesPerQuery: number;
    maxPagesPerQuery: number;

    minRating: number | null;
    requirePhone: boolean;
    categoryFilter: string;

    fetchPlaceDetails: boolean;
    fetchEmails: boolean;

    language: string;
    country: string;
    maxItems: number;
    maxConcurrency: number;
    requestDelayMs: number;

    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface OpeningHours {
    [day: string]: string;
}

/**
 * How a `scrape_by_url` row was matched to its business.
 *
 * - `business_id` — the resolved business matches the identity carried by the link.
 * - `business_name` — resolved by name only: either the link carried no identity,
 *   or the business it points at could not be confirmed (e.g. another branch of a
 *   multi-location brand).
 */
export type LinkMatch = 'business_id' | 'business_name';

/** Canonical, flat business row emitted for every dataset item. */
export interface PlaceRecord {
    featureType: FeatureType;
    scrapedAt: string;

    title: string;
    category: string;
    address: string;
    phone: string | null;
    website: string | null;

    rating: number | null;
    reviewCount: number | null;
    ratingSource: string | null;

    openStatus: string | null;
    permanentlyClosed: boolean;

    latitude: number | null;
    longitude: number | null;
    imageUrl: string | null;

    /** MapQuest place identifier (dedupe key). */
    placeId: string;
    /** MapQuest place identifier, without prefix. */
    mqId: string;
    /** Direct link to the business on MapQuest. */
    mapquestUrl: string;

    addressLine: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
    country: string | null;
    openingHours: OpeningHours | null;

    description: string | null;
    priceLevel: string | null;
    categories: string[];

    emails: string[];
    socials: string[];

    searchQuery: string;
    searchLocation: string;
    searchTaskIndex: number;
    searchTaskLabel: string;
    /** 1-based rank of this business within its search task. */
    position: number | null;
    /** Distance from the task's radius centre, when a radius is in effect. */
    distanceMeters: number | null;
    /** True when the detail toggle enriched this row in place. */
    detailsFetched: boolean;
    /** The MapQuest link this row came from (`scrape_by_url` rows only). */
    sourceUrl: string | null;
    /** How a `scrape_by_url` row was matched to its business (null otherwise). */
    linkMatch: LinkMatch | null;
}

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunContext {
    /**
     * Persist one dataset row. On pay-per-event runs this also charges the PPE event.
     * Returns false when the user's spend limit is hit after a successful write.
     */
    pushData: (record: PlaceRecord) => Promise<boolean | void>;
    log: RunLogger;
}

/** Transparency record for the free-tier gate. */
export interface RunSummaryPaywall {
    /** Whether the platform pay-status env vars were detected. */
    detected: boolean;
    /** Whether the user is on a paid Apify plan. */
    isPaying: boolean;
    /** The user's pricing tier, when known. */
    pricingTier: string | null;
    /** `limit` (cap results) or `block` (no results). */
    mode: string;
    /** Free results were capped below the user's request. */
    limited: boolean;
    /** The run was blocked (no results) because the user is not paying. */
    blocked: boolean;
    /** Global cap enforced for this free run, when capped. */
    freeTierMaxItems: number | null;
    /** Per-search-task cap enforced for this free run, when capped. */
    freeTierMaxPlacesPerTask: number | null;
}

export interface RunSummary {
    features: string[];
    searchTasks: number;
    nearbyTasks: number;
    /** Business links supplied for direct scraping. */
    scrapeUrls: number;
    /** Supplied links that resolved to a business. */
    scrapeUrlsResolved: number;
    /** Search tasks that kept only businesses inside a radius. */
    radiusTasks: number;
    /** Businesses excluded because they fell outside a task's radius (or had no coordinates). */
    distanceFilteredCount: number;
    recordCount: number;
    filteredOutCount: number;
    duplicateCount: number;
    detailsFetched: number;
    detailsFailed: number;
    emailsFound: number;
    pagesFetched: number;
    /** Webhook deliveries accepted by the user's endpoint (0 when no webhook is set). */
    webhooksDelivered: number;
    /** Webhook deliveries the endpoint did not accept — records are still in the dataset. */
    webhooksFailed: number;
    errors: string[];
    /** True when PPE budget was exhausted and collection stopped early. */
    spendingLimitReached: boolean;
    /** Free-tier gating applied to this run (absent on local dev). */
    paywall?: RunSummaryPaywall;
    startedAt: string;
    finishedAt: string;
    durationMs: number;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export const NEARBY_CATEGORY_QUERIES: Record<NearbyCategory, string> = {
    restaurants: 'restaurants',
    hotels: 'hotels',
    cafes: 'coffee shops',
    bars: 'bars',
    gyms: 'gyms',
    dentists: 'dentists',
    doctors: 'doctors',
    pharmacies: 'pharmacies',
    gas_stations: 'gas stations',
    parking: 'parking',
    shopping: 'shopping',
    beauty_salons: 'beauty salons',
    auto_repair: 'auto repair',
    lawyers: 'lawyers',
    real_estate: 'real estate agencies',
    schools: 'schools',
    banks: 'banks',
    hospitals: 'hospitals',
};

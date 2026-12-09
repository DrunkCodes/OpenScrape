/** Shared types for the Resy Real-Time Data Actor. */

export type FeatureType = 'venue_discovery' | 'market_catalog' | 'venue_details';
export type WebhookFormat = 'json' | 'slack';

/** How far contact enrichment got with a record. */
export type EnrichmentStatus =
    | 'not_requested'
    | 'enriched'
    | 'partial'
    | 'not_found'
    | 'failed'
    | 'skipped_no_location';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface SearchTaskInput {
    /** Optional keyword / cuisine / venue-name filter. */
    keyword?: string;
    /** Market: city or area name, e.g. "New York, NY". */
    location?: string;
    maxItems?: number;
    partySize?: number;
    /** Reservation day in YYYY-MM-DD. Defaults to a few days out. */
    day?: string;
    /** Optional explicit latitude for a custom area (used instead of the market centre). */
    latitude?: number;
    /** Optional explicit longitude for a custom area. */
    longitude?: number;
}

export interface NormalizedSearchTask {
    taskIndex: number;
    /** Human-readable label, e.g. "sushi | New York, NY". */
    label: string;
    keyword: string;
    location: string;
    marketCode: string | null;
    locality: string | null;
    region: string | null;
    country: string | null;
    /** Collection centre: the market centre, or explicit coordinates. */
    latitude: number | null;
    longitude: number | null;
    /** Per-task cap (0 = fall back to the global cap). */
    maxItems: number;
    partySize: number;
    day: string;
}

export interface ActorInput {
    // Venue discovery
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    maxPagesPerTask?: number;

    // Full catalog
    enableCatalogScan?: boolean;
    catalogCountries?: string[];
    catalogRegions?: string[];
    catalogCities?: string[];
    catalogKeyword?: string;

    // Venue details
    enableVenueDetails?: boolean;
    venueUrls?: string[];
    venueIds?: Array<string | number>;

    // Optional contact enrichment
    enableContactEnrichment?: boolean;

    // Output & limits
    maxItems?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;

    // Connection
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface NormalizedInput {
    enableSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    maxPagesPerTask: number;

    enableCatalogScan: boolean;
    catalogCountries: string[];
    catalogRegions: string[];
    catalogCities: string[];
    catalogKeyword: string;

    enableVenueDetails: boolean;
    venueUrls: string[];
    venueIds: number[];

    enrichContacts: boolean;

    maxItems: number;
    /** Per-task cap (0 = unlimited). */
    maxPerTask: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface RatingSource {
    source: string | null;
    score: number | null;
    scale: number | null;
    count: number | null;
}

export interface VenueRecord {
    featureType: FeatureType;
    venueId: number | null;
    slug: string | null;
    name: string | null;
    url: string | null;
    deepLink: string | null;
    cuisine: string | null;
    description: string | null;
    whyWeLikeIt: string | null;
    needToKnow: string | null;
    tagline: string | null;
    fromTheVenue: string | null;
    neighborhood: string | null;
    city: string | null;
    region: string | null;
    postCode: string | null;
    country: string | null;
    countryCode: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    crossStreet1: string | null;
    crossStreet2: string | null;
    formattedAddress: string | null;
    latitude: number | null;
    longitude: number | null;
    priceTierId: number | null;
    priceRange: string | null;
    currencySymbol: string | null;
    currencyCode: string | null;
    timeZone: string | null;
    rating: number | null;
    reviewCount: number | null;
    ratingsBySource: RatingSource[];
    collections: string[];
    collectionSlugs: string[];
    pickupDescription: string | null;
    globalDiningAccess: boolean | null;
    globalDiningAccessOnly: boolean | null;
    photoUrl: string | null;
    imageUrls: string[];
    googlePlaceId: string | null;
    foursquareId: string | null;
    locationId: number | null;
    venueGroupId: number | null;
    venueGroupName: string | null;
    waitlistAvailable: boolean | null;
    waitlistLabel: string | null;
    averageBillSize: number | null;
    marketCode: string | null;
    marketLabel: string | null;
    searchKeyword: string | null;
    searchIndex: number | null;
    sourceUrl: string | null;
    scrapedAt: string;

    // Contact enrichment (populated when `enableContactEnrichment` is on).
    website: string | null;
    phone: string | null;
    email: string | null;
    emails: string[];
    emailIsGeneric: boolean | null;
    socials: string[];
    instagram: string | null;
    facebook: string | null;
    x: string | null;
    tiktok: string | null;
    enrichedAt: string | null;
    enrichmentStatus: EnrichmentStatus;
    /** 0–1 confidence that the resolved place is this venue. */
    enrichmentMatchConfidence: number | null;
    /** Distance between the venue and the resolved place, in metres. */
    enrichmentDistanceMeters: number | null;
}

export type DatasetRecord = VenueRecord;

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

/** Outer push callback: return `false` when the run should stop (e.g. spend limit). */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

/**
 * Optional per-record contact enrichment. Features keep the worker pool fed one
 * batch ahead with `enqueue`, then `enrich` each record as it is pushed. When a
 * phase has nothing left to overlap (for example the final batch), `prefetch`
 * resolves the batch to completion in one step.
 */
export interface RecordEnricher {
    /** Start resolving a batch in the background; returns immediately. */
    enqueue(records: VenueRecord[]): void;
    /** Wait until every record enqueued so far has been resolved. */
    waitIdle(): Promise<void>;
    /** Resolve a batch to completion before pushing it. */
    prefetch(records: VenueRecord[]): Promise<void>;
    enrich(record: VenueRecord): Promise<VenueRecord>;
    readonly summary: EnrichmentSummary;
}

export interface PaywallSummary {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
    freeTierMaxUsersPerAccount: number | null;
}

export interface EnrichmentSummary {
    enabled: boolean;
    /** Records contact enrichment was applied to. */
    attempted: number;
    /** Records that gained a website and/or phone number. */
    enriched: number;
    /** Lookups that ran but cleared no confident identity match. */
    notFound: number;
    /** Lookups that could not be completed. */
    failed: number;
    /** Records with no usable coordinates or name to resolve from. */
    skippedNoLocation: number;
    withWebsite: number;
    withPhone: number;
    withEmail: number;
    withSocials: number;
}

export interface RunSummary {
    features: string[];
    markets: string[];
    recordsByType: Record<FeatureType, number>;
    totalRecords: number;
    errors: string[];
    spendingLimitReached: boolean;
    paywall: PaywallSummary;
    enrichment: EnrichmentSummary;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
    /** Optional ISO country for the local proxy session. */
    proxyCountry?: string;
}

export function emptyVenue(featureType: FeatureType): VenueRecord {
    return {
        featureType,
        venueId: null,
        slug: null,
        name: null,
        url: null,
        deepLink: null,
        cuisine: null,
        description: null,
        whyWeLikeIt: null,
        needToKnow: null,
        tagline: null,
        fromTheVenue: null,
        neighborhood: null,
        city: null,
        region: null,
        postCode: null,
        country: null,
        countryCode: null,
        addressLine1: null,
        addressLine2: null,
        crossStreet1: null,
        crossStreet2: null,
        formattedAddress: null,
        latitude: null,
        longitude: null,
        priceTierId: null,
        priceRange: null,
        currencySymbol: null,
        currencyCode: null,
        timeZone: null,
        rating: null,
        reviewCount: null,
        ratingsBySource: [],
        collections: [],
        collectionSlugs: [],
        pickupDescription: null,
        globalDiningAccess: null,
        globalDiningAccessOnly: null,
        photoUrl: null,
        imageUrls: [],
        googlePlaceId: null,
        foursquareId: null,
        locationId: null,
        venueGroupId: null,
        venueGroupName: null,
        waitlistAvailable: null,
        waitlistLabel: null,
        averageBillSize: null,
        marketCode: null,
        marketLabel: null,
        searchKeyword: null,
        searchIndex: null,
        sourceUrl: null,
        scrapedAt: new Date().toISOString(),
        website: null,
        phone: null,
        email: null,
        emails: [],
        emailIsGeneric: null,
        socials: [],
        instagram: null,
        facebook: null,
        x: null,
        tiktok: null,
        enrichedAt: null,
        enrichmentStatus: 'not_requested',
        enrichmentMatchConfidence: null,
        enrichmentDistanceMeters: null,
    };
}

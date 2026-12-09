/** Shared types for the Airbnb Real-Time Data Actor. */

export type WebhookFormat = 'json' | 'slack';

export type RoomType = 'entire_home' | 'private_room' | 'shared_room';

/** All Apify pricing tiers, lowest → highest. `FREE` is the non-paying tier. */
export type PricingTier = 'FREE' | 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM' | 'DIAMOND';

/** How a non-paying (Apify free plan) user is handled. */
export type FreeTierMode = 'limit' | 'block';

/** A collection section the user switched on. */
export type CollectionSection = 'listings' | 'hosts' | 'urls';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

/**
 * Every output cap in one place, so the free-tier gate can clamp them together.
 */
export interface OutputCaps {
    /** Hard ceiling across all rows saved in the run. */
    maxItems: number;
    /** Cap on listing rows from markets (0 = unlimited). */
    maxListings: number;
    /** Cap on listings taken from each market (0 = unlimited). */
    maxListingsPerMarket: number;
    /** Cap on host / portfolio rows. */
    maxHosts: number;
    /** Cap on listing rows built from supplied links. */
    maxListingsFromUrls: number;
}

export interface ActorInput {
    /** Section: collect listing rows for one or more markets. */
    collectListings?: boolean;
    /** Section: group results into host / portfolio rows. */
    collectHosts?: boolean;
    /** Section: enrich listing links you already have. */
    enrichListings?: boolean;

    /** Markets to collect from, e.g. "Austin, TX" or "Lisbon, Portugal" (listings section). */
    locations?: string[];
    /** Markets to build host portfolios from (hosts section). */
    hostLocations?: string[];
    /** Known listing links (urls section). */
    listingUrls?: string[];

    checkIn?: string;
    checkOut?: string;
    adults?: number;
    roomTypes?: RoomType[];

    /** Include host attribution on listing rows (adds a little extra time per business). */
    includeHostDetails?: boolean;

    /** How many listings to take from each market (listings section). */
    maxListingsPerMarket?: number;
    /** How many listing rows to keep in total (listings section). */
    maxListings?: number;
    /** How many host rows to keep (hosts section). */
    maxHosts?: number;
    /** How many listing rows to build from the supplied links (urls section). */
    maxListingsFromUrls?: number;

    maxItems?: number;
    maxRetries?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface NormalizedInput {
    collectListings: boolean;
    collectHosts: boolean;
    enrichListings: boolean;
    locations: string[];
    hostLocations: string[];
    listingUrls: string[];
    checkIn: string;
    checkOut: string;
    adults: number;
    roomTypes: RoomType[];
    includeHostDetails: boolean;
    caps: OutputCaps;
    maxRetries: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

/** One Airbnb listing. */
export interface ListingRecord {
    type: 'listing';
    listingId: string;
    title: string;
    url: string;
    city: string | null;
    neighborhood: string | null;
    location: string | null;
    latitude: number | null;
    longitude: number | null;
    roomType: string | null;
    propertyType: string | null;
    beds: number | null;
    bedrooms: number | null;
    baths: number | null;
    personCapacity: number | null;
    /** Headline price for the selected stay window. */
    price: number | null;
    /** Per-night rate when the market exposes it. */
    pricePerNight: number | null;
    priceDisplay: string | null;
    currency: string | null;
    rating: number | null;
    reviewCount: number | null;
    isGuestFavorite: boolean | null;
    images: string[];
    description: string | null;
    hostId: string | null;
    hostName: string | null;
    hostUrl: string | null;
    isSuperhost: boolean | null;
    searchLocation: string | null;
    checkIn: string | null;
    checkOut: string | null;
    scrapedAt: string;
}

/** One host / portfolio. */
export interface HostRecord {
    type: 'host';
    hostId: string;
    hostName: string | null;
    hostUrl: string | null;
    isSuperhost: boolean | null;
    listingCount: number;
    listings: string[];
    markets: string[];
    minPrice: number | null;
    maxPrice: number | null;
    avgRating: number | null;
    sampleListingUrl: string | null;
    sampleListingTitle: string | null;
    scrapedAt: string;
}

export type DatasetRecord = ListingRecord | HostRecord;

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunContext {
    /** Push one finished record: dataset write, optional charge, optional webhook, free-tier cap. */
    pushData: (record: DatasetRecord) => Promise<void>;
    log: RunLogger;
    /** False once the run should stop collecting (free-tier cap or spending limit). */
    canContinue: () => boolean;
}

/** Free-tier gating state, surfaced in the run output for transparency. */
export interface RunSummaryPaywall {
    detected: boolean;
    isPaying: boolean;
    pricingTier: PricingTier | null;
    blocked: boolean;
    limited: boolean;
    mode: FreeTierMode;
    freeTierMaxItems: number | null;
}

export interface RunSummary {
    /** Sections enabled for this run, e.g. ["listings", "hosts"]. */
    sections: CollectionSection[];
    markets: string[] | null;
    hostMarkets: string[] | null;
    stayWindow: { checkIn: string; checkOut: string };
    listingsExported: number;
    hostsExported: number;
    duplicatesRemoved: number;
    hostDetailsAttached: number;
    marketsWithoutResults: string[];
    spendingLimitReached: boolean;
    freeTierLimitReached: boolean;
    errors: string[];
    paywall: RunSummaryPaywall;
}

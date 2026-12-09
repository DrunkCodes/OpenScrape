/**
 * Core types for the Redfin Real-Time Data Scraper.
 */

/** Discriminator written on every dataset row. */
export type FeatureType = 'property_listing';

export type WebhookFormat = 'json' | 'slack';

/** Property types a user can narrow a search to. */
export type PropertyTypeFilter = 'house' | 'condo' | 'townhouse' | 'multi_family' | 'land' | 'other';

/** Listing statuses a user can narrow a search to. */
export type StatusFilter = 'active' | 'coming_soon' | 'pending';

/** Everything that narrows a search, already normalized. */
export interface ListingFilters {
    minPrice: number | null;
    maxPrice: number | null;
    minBeds: number | null;
    maxBeds: number | null;
    minBaths: number | null;
    minSqft: number | null;
    maxSqft: number | null;
    maxDaysOnMarket: number | null;
    statusFilter: StatusFilter[];
    propertyTypes: PropertyTypeFilter[];
}

/** Raw actor input as received from the Apify Console or API. */
export interface ActorInput {
    searchLocations?: string[];
    maxResultsPerSearch?: number;
    statusFilter?: StatusFilter[];
    propertyTypes?: PropertyTypeFilter[];
    enableLeadDetails?: boolean;
    minPrice?: number | null;
    maxPrice?: number | null;
    minBeds?: number | null;
    maxBeds?: number | null;
    minBaths?: number | null;
    minSqft?: number | null;
    maxSqft?: number | null;
    maxDaysOnMarket?: number | null;
    maxItems?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
}

/** Input after defaults and cleaning. */
export interface NormalizedInput {
    searchLocations: string[];
    maxResultsPerSearch: number;
    statusFilter: StatusFilter[];
    propertyTypes: PropertyTypeFilter[];
    enableLeadDetails: boolean;
    filters: ListingFilters;
    maxItems: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

/** Listing-agent contact details attached to a listing. */
export interface LeadDetails {
    agentName: string | null;
    brokerName: string | null;
    agentPhone: string | null;
    officePhone: string | null;
    agentEmail: string | null;
    agentUrl: string | null;
    agentWebsite: string | null;
    facebook: string | null;
    linkedin: string | null;
    instagram: string | null;
    twitter: string | null;
}

/** One row per property listing. Lead fields are always present, possibly empty. */
export interface ListingRecord {
    featureType: FeatureType;
    source: 'redfin';

    // Identification
    propertyId: string | null;
    listingId: string | null;
    url: string | null;

    // Location
    address: string | null;
    street: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    neighborhood: string | null;
    latitude: number | null;
    longitude: number | null;

    // Numbers
    price: number | null;
    pricePerSqft: number | null;
    beds: number | null;
    baths: number | null;
    sqft: number | null;
    lotSize: number | null;
    yearBuilt: number | null;
    daysOnMarket: number | null;
    hoa: number | null;

    // Classification
    propertyType: string | null;
    status: string | null;

    // Lead details (empty when none were found — the row is still exported)
    agentName: string | null;
    brokerName: string | null;
    agentPhone: string | null;
    officePhone: string | null;
    agentEmail: string | null;
    agentUrl: string | null;
    agentWebsite: string | null;
    facebook: string | null;
    linkedin: string | null;
    instagram: string | null;
    twitter: string | null;
    hasLeadDetails: boolean;
    leadDetailsEnabled: boolean;

    // Provenance
    searchLocation: string | null;
    scrapedAt: string;
}

export type DatasetRecord = ListingRecord;

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

/**
 * Persist one dataset row. On pay-per-event runs this also charges the event.
 * Returns `false` when the user's spend limit was reached after a successful write.
 * May throw `SpendingLimitReachedError` when the budget is exhausted with nothing written.
 */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export interface RunContext {
    pushData: PushDataFn;
    log: RunLogger;
}


/** Transparency record for the free-tier gate. */
export interface RunSummaryPaywall {
    /** Whether the platform pay-status variables were detected. */
    detected: boolean;
    /** Whether the user is on a paid Apify plan. */
    isPaying: boolean;
    /** The user's pricing tier, when known. */
    pricingTier: string | null;
    /** Results were capped below what the user asked for. */
    limited: boolean;
    /** The run was stopped before any work because the user is not paying. */
    blocked: boolean;
    /** The global cap enforced for this free run, when capped. */
    freeTierMaxItems: number | null;
    /** The per-metro cap enforced for this free run, when capped. */
    freeTierMaxItemsPerSearch: number | null;
}

/** Outcome of a run — written to the key-value store as `OUTPUT`. */
export interface RunSummary {
    locations: string[];
    listingsExported: number;
    leadDetailsFound: number;
    leadDetailsMissing: number;
    errors: string[];
    /** True when the user's maximum cost for this run was reached and collection stopped. */
    spendingLimitReached: boolean;
    startedAt: string;
    finishedAt: string;
    /** Free-tier gating applied to this run. */
    paywall?: RunSummaryPaywall;
}

/** Builds an empty lead block so every row has the same shape. */
export function emptyLeadDetails(): LeadDetails {
    return {
        agentName: null,
        brokerName: null,
        agentPhone: null,
        officePhone: null,
        agentEmail: null,
        agentUrl: null,
        agentWebsite: null,
        facebook: null,
        linkedin: null,
        instagram: null,
        twitter: null,
    };
}

/** True when at least one usable contact point was found. */
export function hasAnyLead(details: LeadDetails): boolean {
    return Boolean(
        details.agentName ||
            details.brokerName ||
            details.agentPhone ||
            details.officePhone ||
            details.agentEmail ||
            details.agentWebsite ||
            details.agentUrl ||
            details.facebook ||
            details.linkedin ||
            details.instagram ||
            details.twitter,
    );
}

/**
 * True when a listing carries at least one actual contact channel (a phone number,
 * email address, website, profile link, or social profile). A name alone is not a
 * channel — this is what the `hasLeadDetails` column on each row reports.
 */
export function hasContactChannel(details: LeadDetails): boolean {
    return Boolean(
        details.agentPhone ||
            details.officePhone ||
            details.agentEmail ||
            details.agentWebsite ||
            details.agentUrl ||
            details.facebook ||
            details.linkedin ||
            details.instagram ||
            details.twitter,
    );
}


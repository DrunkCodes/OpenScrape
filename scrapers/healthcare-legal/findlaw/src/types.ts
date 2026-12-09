// ============================================================================
// FindLaw Real-Time Data - Type Definitions
// ============================================================================

export type FeatureType =
    | 'lawyer_search'
    | 'lawyer_profile'
    | 'firm_search'
    | 'firm_profile'
    | 'scrape_by_url';

export type WebhookFormat = 'json' | 'slack';

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

/**
 * Optional per-combination export cap. A row applies to a location combination
 * when every field it fills in matches that combination; the first match wins.
 * A row with no location fields at all acts as a fallback for any combination.
 */
export interface CombinationLimitRow {
    practiceArea?: string;
    state?: string;
    city?: string;
    maxResults?: number;
}

/**
 * One search task: a practice area in a place. A row with no practice area is a
 * state-wide pull regardless of specialty. `maxResults` caps just this task and
 * falls back to the global default when left empty.
 */
export interface SearchTaskInput {
    practiceArea?: string;
    state?: string;
    city?: string;
    maxResults?: number;
}

/** A task after normalization: state is guaranteed, the cap is resolved. */
export interface SearchTask {
    practiceArea?: string;
    state: string;
    city?: string;
    maxResults: number;
}

export interface ActorInput {
    // Lawyer search
    enableSearchLawyers?: boolean;
    searchTasks?: SearchTaskInput[];
    searchDepth?: number;
    searchMaxResultsPerTask?: number;

    // Firm search
    enableSearchFirms?: boolean;
    firmSearchTasks?: SearchTaskInput[];
    firmSearchDepth?: number;
    firmSearchMaxResultsPerTask?: number;

    // Deprecated: earlier versions took three parallel lists plus a global
    // default. Still honored so saved inputs keep working.
    searchPracticeAreas?: string[];
    searchStates?: string[];
    searchCities?: string[];
    searchMaxResultsPerCombination?: number;
    searchCombinationLimits?: CombinationLimitRow[];
    firmSearchPracticeAreas?: string[];
    firmSearchStates?: string[];
    firmSearchCities?: string[];
    firmSearchMaxResultsPerCombination?: number;
    firmSearchCombinationLimits?: CombinationLimitRow[];

    // Lawyer profiles
    enableLawyerProfiles?: boolean;
    lawyerUrls?: string[];

    // Firm profiles
    enableFirmProfiles?: boolean;
    firmUrls?: string[];

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Lead details (enable, never filter)
    enableLeadDetails?: boolean;

    // Global
    maxItems?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface NormalizedInput {
    enableSearchLawyers: boolean;
    searchTasks: SearchTask[];
    searchDepth: number;

    enableSearchFirms: boolean;
    firmSearchTasks: SearchTask[];
    firmSearchDepth: number;

    enableLawyerProfiles: boolean;
    lawyerUrls: string[];

    enableFirmProfiles: boolean;
    firmUrls: string[];

    enableScrapeByUrl: boolean;
    scrapeUrls: string[];

    enableLeadDetails: boolean;

    maxItems: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

// ---------------------------------------------------------------------------
// Data records
// ---------------------------------------------------------------------------

export interface FindLawyerRecord {
    // Core identification
    featureType: FeatureType;
    id: string | null;
    url: string | null;
    name: string | null;
    firmName: string | null;
    firmUrl: string | null;
    profileImage: string | null;

    // Location
    city: string | null;
    state: string | null;
    address: string | null;
    zipCode: string | null;

    // Contact info
    phone: string | null;
    email: string | null;
    website: string | null;
    websites: string[] | null;
    socials: string[] | null;

    // Professional details
    practiceAreas: string[] | null;
    mainPracticeArea: string | null;
    yearsExperience: number | null;
    bio: string | null;
    overview: string | null;

    // Badges & credentials
    freeConsultation: boolean | null;
    superLawyers: boolean | null;
    superLawyersCount: number | null;
    avPreeminent: boolean | null;
    leadCounsel: boolean | null;

    // Reviews
    rating: number | null;
    reviewCount: number | null;

    // Awards & honors
    awards: string[] | null;
    honors: string[] | null;

    // Languages
    languages: string[] | null;

    /** True when lead details were collected for this row. */
    enriched?: boolean;

    // Metadata
    scrapedAt: string;
}

export interface FindFirmRecord {
    // Core identification
    featureType: FeatureType;
    id: string | null;
    url: string | null;
    name: string | null;
    profileImage: string | null;

    // Location
    city: string | null;
    state: string | null;
    address: string | null;
    addressLine2: string | null;
    zipCode: string | null;

    // Contact info
    phone: string | null;
    email: string | null;
    website: string | null;
    websites: string[] | null;
    socials: string[] | null;

    // Professional details
    practiceAreas: string[] | null;
    mainPracticeArea: string | null;
    yearsExperience: number | null;
    description: string | null;
    firmSize: string | null;

    // Badges & credentials
    freeConsultation: boolean | null;
    superLawyers: boolean | null;
    superLawyersCount: number | null;

    // Reviews
    rating: number | null;
    reviewCount: number | null;

    // Attorneys
    attorneys: FirmAttorney[] | null;
    attorneyCount: number | null;

    // Additional info
    appointments: string | null;
    creditCardsAccepted: boolean | null;
    virtualAppointments: boolean | null;

    /** True when lead details were collected for this row. */
    enriched?: boolean;

    // Metadata
    scrapedAt: string;
}

export interface FirmAttorney {
    name: string | null;
    url: string | null;
    title: string | null;
    profileImage: string | null;
    superLawyers: boolean | null;
}

export type DatasetRecord = FindLawyerRecord | FindFirmRecord;

// ---------------------------------------------------------------------------
// Runner context & summary
// ---------------------------------------------------------------------------

export type RunLogger = {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
};

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: RunLogger;
}

export interface RunActorResult {
    totalPushed: number;
    durationMs: number;
    spendingLimitReached: boolean;
}

export interface PaywallSummary {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
}

export interface RunSummary {
    featuresEnabled: string[];
    totalPushed: number;
    durationMs: number;
    errors: string[];
    spendingLimitReached: boolean;
    paywall: PaywallSummary;
}

// ---------------------------------------------------------------------------
// Factory functions
// ---------------------------------------------------------------------------

export function emptyLawyerRecord(featureType: FeatureType, _source: string): FindLawyerRecord {
    return {
        featureType,
        id: null,
        url: null,
        name: null,
        firmName: null,
        firmUrl: null,
        profileImage: null,
        city: null,
        state: null,
        address: null,
        zipCode: null,
        phone: null,
        email: null,
        website: null,
        websites: null,
        socials: null,
        practiceAreas: null,
        mainPracticeArea: null,
        yearsExperience: null,
        bio: null,
        overview: null,
        freeConsultation: null,
        superLawyers: null,
        superLawyersCount: null,
        avPreeminent: null,
        leadCounsel: null,
        rating: null,
        reviewCount: null,
        awards: null,
        honors: null,
        languages: null,
        scrapedAt: new Date().toISOString(),
    };
}

export function emptyFirmRecord(featureType: FeatureType, _source: string): FindFirmRecord {
    return {
        featureType,
        id: null,
        url: null,
        name: null,
        profileImage: null,
        city: null,
        state: null,
        address: null,
        addressLine2: null,
        zipCode: null,
        phone: null,
        email: null,
        website: null,
        websites: null,
        socials: null,
        practiceAreas: null,
        mainPracticeArea: null,
        yearsExperience: null,
        description: null,
        firmSize: null,
        freeConsultation: null,
        superLawyers: null,
        superLawyersCount: null,
        rating: null,
        reviewCount: null,
        attorneys: null,
        attorneyCount: null,
        appointments: null,
        creditCardsAccepted: null,
        virtualAppointments: null,
        scrapedAt: new Date().toISOString(),
    };
}

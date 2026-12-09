/** Shared types for the OpenTable Real-Time Data Actor. */

export type FeatureType = 'search' | 'restaurant_details';
export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface SearchTaskInput {
    keyword?: string;
    location?: string;
    maxItems?: number;
    partySize?: number;
    dateTime?: string;
    priceBands?: Array<string | number>;
}

export interface NormalizedSearchTask {
    taskIndex: number;
    /** Human-readable label, e.g. "sushi | New York, NY". */
    label: string;
    keyword: string;
    location: string;
    /** Resolved OpenTable market identifier, when the location is known. */
    metroId: number | null;
    latitude: number | null;
    longitude: number | null;
    /** Per-task cap (0 = fall back to the global cap). */
    maxItems: number;
    partySize: number;
    dateTime: string;
    priceBandIds: number[];
}

export interface ActorInput {
    // Restaurant discovery
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    maxDepthPerTask?: number;
    enrichContacts?: boolean;

    // Restaurant details
    enableRestaurantDetails?: boolean;
    restaurantUrls?: string[];
    restaurantIds?: Array<string | number>;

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
    maxDepthPerTask: number;
    enrichContacts: boolean;

    enableRestaurantDetails: boolean;
    restaurantUrls: string[];
    restaurantIds: number[];

    maxItems: number;
    /** Per-task cap (0 = unlimited). */
    maxPerTask: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface RestaurantRecord {
    featureType: FeatureType;
    restaurantId: number | null;
    name: string | null;
    url: string | null;
    description: string | null;
    type: string | null;
    diningStyle: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    state: string | null;
    postCode: string | null;
    country: string | null;
    neighborhood: string | null;
    latitude: number | null;
    longitude: number | null;
    priceBandId: number | null;
    priceBandName: string | null;
    priceRange: string | null;
    currencySymbol: string | null;
    rating: number | null;
    reviewCount: number | null;
    reservationCount: number | null;
    primaryCuisine: string | null;
    cuisine: string[];
    hasBar: boolean | null;
    hasCounter: boolean | null;
    hasHighTop: boolean | null;
    hasOutdoor: boolean | null;
    hasPrivateDining: boolean | null;
    hasEnhancedPrivateDining: boolean | null;
    hasTakeout: boolean | null;
    maxPartySize: number | null;
    photoUrl: string | null;
    imageUrls: string[];
    awards: string[];
    phoneNumber: string | null;
    formattedPhoneNumber: string | null;
    offers: string[];
    deliveryPartners: string[];
    orderOnlineUrl: string | null;
    website: string | null;
    websites: string[];
    email: string | null;
    emails: string[];
    socials: string[];
    topReviewText: string | null;
    marketLabel: string | null;
    searchKeyword: string | null;
    searchIndex: number | null;
    sourceUrl: string | null;
    scrapedAt: string;
}

export type DatasetRecord = RestaurantRecord;

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

/** Outer push callback: return `false` when the run should stop (e.g. spend limit). */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export interface PaywallSummary {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
    freeTierMaxUsersPerAccount: number | null;
}

export interface RunSummary {
    features: string[];
    markets: string[];
    recordsByType: Record<FeatureType, number>;
    totalRecords: number;
    errors: string[];
    spendingLimitReached: boolean;
    paywall: PaywallSummary;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export function emptyRestaurant(featureType: FeatureType): RestaurantRecord {
    return {
        featureType,
        restaurantId: null,
        name: null,
        url: null,
        description: null,
        type: null,
        diningStyle: null,
        addressLine1: null,
        addressLine2: null,
        city: null,
        state: null,
        postCode: null,
        country: null,
        neighborhood: null,
        latitude: null,
        longitude: null,
        priceBandId: null,
        priceBandName: null,
        priceRange: null,
        currencySymbol: null,
        rating: null,
        reviewCount: null,
        reservationCount: null,
        primaryCuisine: null,
        cuisine: [],
        hasBar: null,
        hasCounter: null,
        hasHighTop: null,
        hasOutdoor: null,
        hasPrivateDining: null,
        hasEnhancedPrivateDining: null,
        hasTakeout: null,
        maxPartySize: null,
        photoUrl: null,
        imageUrls: [],
        awards: [],
        phoneNumber: null,
        formattedPhoneNumber: null,
        offers: [],
        deliveryPartners: [],
        orderOnlineUrl: null,
        website: null,
        websites: [],
        email: null,
        emails: [],
        socials: [],
        topReviewText: null,
        marketLabel: null,
        searchKeyword: null,
        searchIndex: null,
        sourceUrl: null,
        scrapedAt: new Date().toISOString(),
    };
}

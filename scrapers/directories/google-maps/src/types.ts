export type FeatureType = 'search' | 'nearby' | 'place' | 'review' | 'scrape_by_url';

export type PriceLevel = 'free' | 'inexpensive' | 'moderate' | 'expensive' | 'very_expensive';

export type WebhookFormat = 'json' | 'slack';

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
}

export interface NormalizedSearchTask {
    taskIndex: number;
    label: string;
    query: string;
    location: string;
    latitude: number | null;
    longitude: number | null;
    zoom: number;
    placesPerQuery: number;
}

export interface ActorInput {
    // Search
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    placesPerQuery?: number;
    maxPagesPerQuery?: number;
    minRating?: number;
    priceLevels?: PriceLevel[];
    openNow?: boolean;
    excludeClosed?: boolean;
    requirePhone?: boolean;
    requireWebsite?: boolean;
    categoryFilter?: string;
    fetchExtendedDetails?: boolean;
    fetchReviewsOnSearch?: boolean;
    searchMaxReviewsPerPlace?: number;
    fetchEmails?: boolean;

    // Nearby discovery
    enableNearby?: boolean;
    nearbyCategories?: NearbyCategory[];
    nearbyLocation?: string;
    nearbyRadiusMeters?: number;
    placesPerCategory?: number;

    // Place details
    enablePlaceDetails?: boolean;
    placeUrls?: string[];
    fetchReviewsOnDetails?: boolean;
    maxReviewsPerPlace?: number;
    includeImages?: boolean;

    // Reviews
    enableReviews?: boolean;
    reviewPlaceUrls?: string[];
    reviewsPerPlace?: number;
    minReviewRating?: number;
    includeReviewImages?: boolean;
    includeOwnerResponses?: boolean;

    // Lead generation filters (applied across search/nearby)
    enableLeadFilters?: boolean;
    leadRequirePhone?: boolean;
    leadRequireWebsite?: boolean;
    leadMinRating?: number;

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Global
    language?: string;
    country?: string;
    maxItems?: number;
    includeRaw?: boolean;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export interface RunContext {
    pushData: (record: DatasetRecord) => Promise<void>;
    log: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    };
}

export interface LinkSource {
    link: string | null;
    source: string | null;
}

export interface AddressParts {
    street: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
    country: string | null;
    borough: string | null;
}

export interface ReviewRecord {
    featureType: 'review';
    reviewId: string | null;
    placeId: string | null;
    placeTitle: string | null;
    placeUrl: string | null;
    authorName: string | null;
    authorUrl: string | null;
    authorPhoto: string | null;
    rating: number | null;
    text: string | null;
    textTranslated: string | null;
    relativeDate: string | null;
    publishedAt: string | null;
    likes: number | null;
    images: string[];
    ownerResponse: string | null;
    ownerResponseDate: string | null;
    language: string | null;
    sourceUrl?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export interface PlaceRecord {
    featureType: FeatureType;
    title: string | null;
    placeId: string | null;
    dataId: string | null;
    cid: string | null;
    category: string | null;
    categories: string[];
    address: string | null;
    completeAddress: AddressParts | null;
    neighborhood: string | null;
    latitude: number | null;
    longitude: number | null;
    plusCode: string | null;
    phone: string | null;
    website: string | null;
    rating: number | null;
    reviewCount: number | null;
    reviewsPerRating: Record<string, number> | null;
    priceRange: string | null;
    status: string | null;
    description: string | null;
    timezone: string | null;
    openHours: Record<string, string[]> | null;
    popularTimes: Record<string, Record<string, number>> | null;
    thumbnail: string | null;
    images: string[];
    reservations: LinkSource[];
    orderOnline: LinkSource[];
    menu: LinkSource | null;
    owner: { id: string | null; name: string | null; link: string | null } | null;
    placeUrl: string | null;
    kgId: string | null;
    emails: string[];
    reviewsUrl: string | null;
    reviews?: ReviewRecord[];
    searchQuery?: string | null;
    searchLocation?: string | null;
    searchTaskIndex?: number | null;
    searchTaskLabel?: string | null;
    position?: number | null;
    sourceUrl?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export type DatasetRecord = PlaceRecord | ReviewRecord;

export interface NormalizedInput extends Omit<
    ActorInput,
    | 'minRating'
    | 'leadMinRating'
    | 'minReviewRating'
    | 'searchTasks'
    | 'webhookUrl'
    | 'webhookFormat'
    | 'fetchReviewsOnSearch'
    | 'searchMaxReviewsPerPlace'
> {
    enableSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    placesPerQuery: number;
    maxPagesPerQuery: number;
    minRating: number | null;
    priceLevels: PriceLevel[];
    openNow: boolean;
    excludeClosed: boolean;
    requirePhone: boolean;
    requireWebsite: boolean;
    categoryFilter: string;
    fetchExtendedDetails: boolean;
    hadExtendedDetailsRequested: boolean;
    fetchReviewsOnSearch: boolean;
    searchMaxReviewsPerPlace: number;
    fetchEmails: boolean;
    hadSearchReviewsRequested: boolean;

    enableNearby: boolean;
    nearbyCategories: NearbyCategory[];
    nearbyLocation: string;
    nearbyRadiusMeters: number;
    placesPerCategory: number;

    enablePlaceDetails: boolean;
    placeUrls: string[];
    fetchReviewsOnDetails: boolean;
    maxReviewsPerPlace: number;
    includeImages: boolean;

    enableReviews: boolean;
    reviewPlaceUrls: string[];
    reviewsPerPlace: number;
    minReviewRating: number | null;
    includeReviewImages: boolean;
    includeOwnerResponses: boolean;

    leadMode: boolean;
    leadRequirePhone: boolean;
    leadRequireWebsite: boolean;
    leadMinRating: number | null;

    enableScrapeByUrl: boolean;
    scrapeUrls: string[];

    language: string;
    country: string;
    maxItems: number;
    includeRaw: boolean;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface ParsedMapsUrl {
    title: string | null;
    dataId: string | null;
    placeId: string | null;
    latitude: number | null;
    longitude: number | null;
    zoom: number | null;
    kgId: string | null;
    cid: string | null;
    originalUrl: string;
    resolvedUrl: string;
}

export interface SearchRequest {
    query: string;
    searchLocation?: string;
    latitude: number;
    longitude: number;
    zoom: number;
    offset: number;
    language: string;
    country: string;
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
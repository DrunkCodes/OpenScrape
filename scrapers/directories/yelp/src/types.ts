// ---------------------------------------------------------------------------
// Locale & shared primitives
// ---------------------------------------------------------------------------

export type YelpLocaleCode = 'US';

export type FeatureType =
    | 'business_search'
    | 'business_details'
    | 'business_reviews'
    | 'business_photos'
    | 'scrape_by_url'
    | 'category_browse'
    | 'events';

export type FilterPreset = 'none' | 'lead_gen' | 'seo_audit' | 'high_rating' | 'custom';

/** User-selected feature mode (one per actor run). */
export type ActiveFeature =
    | 'search'
    | 'details'
    | 'reviews'
    | 'photos'
    | 'category'
    | 'scrape'
    | 'events'
    | 'pipeline';

export type SearchSortBy = 'recommended' | 'rating' | 'review_count' | 'distance';

export type ReviewsSortBy =
    | 'DATE_DESC'
    | 'DATE_ASC'
    | 'RATING_DESC'
    | 'RATING_ASC'
    | 'ELITE'
    | 'LOWEST_RATED';

export type ReviewsConfidence = 'HIGH_CONFIDENCE' | 'LOW_CONFIDENCE' | 'ALL';

export type PhotosSortBy = 'newest' | 'oldest' | 'highest_rated';

export type PhotosCategory = 'food' | 'menu' | 'inside' | 'outside' | 'all' | '';

export type ScrapeExtractType =
    | 'auto'
    | 'search'
    | 'business'
    | 'reviews'
    | 'photos'
    | 'category'
    | 'events';

export type EventsSortBy = 'date' | 'popular' | 'distance';

export type EmailSource = 'website' | 'jsonld' | 'mailto' | null;

// ---------------------------------------------------------------------------
// Address & business profile core
// ---------------------------------------------------------------------------

export interface AddressObject {
    street: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    country: string | null;
    formatted: string | null;
}

export interface Coordinates {
    latitude: number;
    longitude: number;
}

export interface SocialLink {
    platform: string;
    url: string;
}

export interface HourEntry {
    day: string;
    opens: string | null;
    closes: string | null;
    isOvernight: boolean;
}

export interface RatingDistribution {
    '1': number;
    '2': number;
    '3': number;
    '4': number;
    '5': number;
}

/** Canonical business identity + contact fields shared across business-facing features. */
export interface BusinessProfileCore {
    name: string;
    bizId: string | null;
    encBizId: string | null;
    url: string;
    yelpProfileUrl: string | null;
    phone: string | null;
    phoneE164: string | null;
    website: string | null;
    websiteFinal: string | null;
    email: string | null;
    emailSource: EmailSource;
    rating: number | null;
    reviewCount: number | null;
    priceRange: string | null;
    categories: string[];
    primaryCategory: string | null;
    description: string | null;
    address: AddressObject | null;
    neighborhood: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    country: string | null;
    coordinates: Coordinates | null;
    isClaimed: boolean | null;
    isClosed: boolean | null;
    imageUrl: string | null;
    dataCompletenessScore: number;
}

export type PartialBusinessProfile = Partial<Omit<BusinessProfileCore, 'dataCompletenessScore'>> & {
    name?: string;
    url?: string;
};

// ---------------------------------------------------------------------------
// Input types
// ---------------------------------------------------------------------------

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

/** Global post-scrape filters applied to all business rows. */
export interface BusinessPostFilters {
    filterMinRating?: number;
    filterMaxRating?: number;
    filterMinReviewCount?: number;
    filterMaxReviewCount?: number;
    filterRequirePhone?: boolean;
    filterRequireWebsite?: boolean;
    filterRequireEmail?: boolean;
    filterExcludeClosed?: boolean;
    filterExcludeAds?: boolean;
    filterCategoriesInclude?: string[];
    filterCategoriesExclude?: string[];
    filterMinCompletenessScore?: number;
}

/** Post-scrape filters for photo rows. */
export interface PhotoPostFilters {
    photosDateFrom?: string;
    photosDateTo?: string;
    photosCategory?: PhotosCategory;
    photosWithCaptionOnly?: boolean;
}

/** Post-scrape filters for review rows. */
export interface ReviewPostFilters {
    reviewsDateFrom?: string;
    reviewsDateTo?: string;
    reviewsMinWordCount?: number;
    reviewsKeywordsInclude?: string[];
    reviewsKeywordsExclude?: string[];
    reviewsEliteOnly?: boolean;
    reviewsWithPhotosOnly?: boolean;
    reviewsWithTextOnly?: boolean;
    reviewsMinRating?: number;
    reviewsMaxRating?: number;
}

export interface ActorInput extends BusinessPostFilters, ReviewPostFilters, PhotoPostFilters {
    locale?: YelpLocaleCode | string;
    /** Regional Yelp domain for HTTP access (Apify gateway). Data locale stays in `locale`. */
    accessLocale?: string;
    maxItems?: number;
    proxyConfiguration?: ProxyConfigurationInput;
    includeEmailFromWebsite?: boolean;
    emailMaxContactPages?: number;
    emailTimeoutSeconds?: number;
    filterPreset?: FilterPreset;

    /** Optional real-time delivery: each record is also POSTed to this URL. */
    webhookUrl?: string;
    /** Payload shape for the webhook: full record (json) or Slack message (slack). */
    webhookFormat?: WebhookFormat;

    /** Resolved internally from feature checkboxes (one per run). API override optional. */
    activeFeature?: ActiveFeature;

    enableBusinessSearch?: boolean;
    enableBusinessDetails?: boolean;
    enableBusinessReviews?: boolean;
    enableBusinessPhotos?: boolean;
    enableScrapeByUrl?: boolean;
    enableCategoryBrowse?: boolean;
    enableEvents?: boolean;
    enableFullPipeline?: boolean;

    searchQueries?: string[];
    searchKeywords?: string[];
    searchLocations?: string[];
    searchUrls?: string[];
    searchMaxResultsPerQuery?: number;
    searchPage?: number;
    searchMaxPages?: number;
    searchSort?: SearchSortBy;
    searchCategory?: string;
    searchPrice?: string;
    searchOpenNow?: boolean;
    searchOpenAt?: string;
    searchOpenOn?: string;
    searchAttributes?: string[];
    searchDistance?: number;
    searchRating?: number;
    searchEnrichContacts?: boolean;
    searchIncludeSponsored?: boolean;
    /** Visit yelp.com before search requests (anti-bot). Default: true when search runs. */
    searchWarmSession?: boolean;
    /** Google/Bing entry flows before search (Lead-Gen pattern). Default: true. */
    searchNaturalNavigation?: boolean;
    /** Weights for entry modes, e.g. "google:0.6,direct:0.3,bing:0.1" or object. */
    entryFlowRatios?: { google?: number; direct?: number; bing?: number } | string;

    businessUrls?: string[];
    businessAliases?: string[];
    encBizIds?: string[];
    includeHours?: boolean;
    includeAmenities?: boolean;
    includePhotos?: boolean;
    includeMenu?: boolean;
    includeRatingDistribution?: boolean;
    includeSocialLinks?: boolean;
    includeServiceArea?: boolean;
    includePaymentMethods?: boolean;

    reviewsEncBizIds?: string[];
    reviewsBusinessUrls?: string[];
    reviewsMaxPerBusiness?: number;
    reviewsSortBy?: ReviewsSortBy;
    reviewsFilterByRating?: number[];
    reviewsLanguage?: string;
    reviewsMinConfidence?: ReviewsConfidence;
    reviewsIncludeBusinessContact?: boolean;

    photosEncBizIds?: string[];
    photosBusinessUrls?: string[];
    photosMaxPerBusiness?: number;
    photosSortBy?: PhotosSortBy;
    photosDateFrom?: string;
    photosDateTo?: string;
    photosCategory?: PhotosCategory;
    photosWithCaptionOnly?: boolean;
    photosIncludeUserInfo?: boolean;
    photosIncludeBusinessContact?: boolean;

    scrapeUrls?: string[];
    scrapeExtractType?: ScrapeExtractType;
    scrapeMaxPages?: number;
    scrapeInheritFeatureFilters?: boolean;

    categoryUrls?: string[];
    categoryNames?: string[];
    categoryLocation?: string;
    categoryMaxBusinesses?: number;
    categorySort?: SearchSortBy;
    categoryPrice?: string;
    categoryOpenNow?: boolean;
    categoryAttributes?: string[];
    categoryDistance?: number;
    categoryRating?: number;
    categoryEnrichContacts?: boolean;
    categoryIncludeSubcategories?: boolean;

    eventsLocation?: string;
    eventsUrls?: string[];
    eventsMaxItems?: number;
    eventsDateFrom?: string;
    eventsDateTo?: string;
    eventsFreeOnly?: boolean;
    eventsCategory?: string;
    eventsSortBy?: EventsSortBy;
    eventsKeywordsInclude?: string[];

    pipelineQueries?: string[];
    pipelineMaxBusinesses?: number;
    pipelineFetchReviews?: boolean;
    pipelineReviewsMax?: number;
    pipelineIncludeEmail?: boolean;
    /** Shared Yelp search URL for Lead-Gen referer chain (pipeline / batch runs). */
    leadGenListingRefererUrl?: string;
    /** First business in batch uses homepage warm + natural nav. Default true. */
    leadGenStagedSearchEntry?: boolean;
    /** Shared Playwright session for search → details chains (e.g. Full Pipeline). */
    leadGenSessionKeyPrefix?: string;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    headless?: boolean;
    outputFile?: string;
}

export interface BaseRecord {
    featureType: FeatureType;
    locale: string;
    scrapedAt: string;
    url: string;
}

export interface BusinessSearchRecord extends BaseRecord, BusinessProfileCore {
    featureType: 'business_search';
    query: string;
    position: number;
    page: number;
    isAd: boolean;
    snippet: string | null;
    distanceMiles: number | null;
    hoursSummary: string | null;
}

export interface BusinessDetailsRecord extends BaseRecord, BusinessProfileCore {
    featureType: 'business_details';
    hours: HourEntry[];
    isOpenNow: boolean | null;
    amenities: string[];
    serviceArea: string[] | null;
    paymentMethods: string[] | null;
    socialLinks: SocialLink[];
    ratingDistribution: RatingDistribution | null;
    yearEstablished: number | null;
    yearsInBusiness: number | null;
    photoUrls: string[];
    logoUrl: string | null;
    menuUrl: string | null;
    menuItems: Array<{ name: string; price: string | null; description: string | null }> | null;
    platformAttributes: Record<string, unknown>;
    ownerName: string | null;
    bookingUrl: string | null;
}

export interface ReviewAuthor {
    name: string | null;
    profileUrl: string | null;
    reviewCount: number | null;
    photoUrl: string | null;
    location: string | null;
}

export interface OwnerResponse {
    text: string | null;
    date: string | null;
}

export interface BusinessReviewRecord extends BaseRecord {
    featureType: 'business_reviews';
    reviewId: string | null;
    encBizId: string | null;
    bizId: string | null;
    businessName: string | null;
    businessPhone: string | null;
    businessWebsite: string | null;
    businessRating: number | null;
    rating: number;
    text: string | null;
    date: string | null;
    author: ReviewAuthor;
    photos: string[];
    isElite: boolean | null;
    checkInCount: number | null;
    usefulCount: number | null;
    ownerResponse: OwnerResponse | null;
}

export interface BusinessPhotoRecord extends BaseRecord {
    featureType: 'business_photos';
    photoId: string | null;
    encBizId: string | null;
    bizId: string | null;
    businessName: string | null;
    businessPhone: string | null;
    businessWebsite: string | null;
    thumbnailUrl: string | null;
    caption: string | null;
    uploadDate: string | null;
    author: ReviewAuthor | null;
    category: string | null;
    position: number;
}

export interface ScrapeByUrlRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    sourceUrl: string;
    detectedPageType: string;
    data: Record<string, unknown>;
}

export interface CategoryBrowseRecord extends BaseRecord, BusinessProfileCore {
    featureType: 'category_browse';
    category: string;
    categoryUrl: string;
    position: number;
    page: number;
}

export interface EventVenue {
    name: string | null;
    url: string | null;
}

export interface EventsRecord extends BaseRecord {
    featureType: 'events';
    eventId: string | null;
    title: string;
    date: string | null;
    endDate: string | null;
    venue: EventVenue;
    venueUrl: string | null;
    address: AddressObject | null;
    coordinates: Coordinates | null;
    price: string | null;
    isFree: boolean | null;
    category: string | null;
    organizer: string | null;
    attendeeCount: number | null;
    description: string | null;
    imageUrl: string | null;
}

export type DatasetRecord =
    | BusinessSearchRecord
    | BusinessDetailsRecord
    | BusinessReviewRecord
    | BusinessPhotoRecord
    | ScrapeByUrlRecord
    | CategoryBrowseRecord
    | EventsRecord;

export type WebhookFormat = 'json' | 'slack';

// ---------------------------------------------------------------------------
// Run context & helpers
// ---------------------------------------------------------------------------

import type { FilterStatsCounter } from './utils/filters.js';

export type { FilterStatsCounter };

export interface RunContext {
    /**
     * Push one dataset row (and charge PPE when configured).
     * Returns false when the user's spending limit is reached — callers should stop.
     */
    pushData: (record: DatasetRecord) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
    filterStats?: FilterStatsCounter;
}

export interface RunActorResult {
    spendingLimitReached: boolean;
}

export interface ParsedSearchQuery {
    keyword: string;
    location: string;
    raw: string;
}

export interface YelpSearchFilterOptions {
    sort?: SearchSortBy;
    category?: string;
    price?: string;
    openNow?: boolean;
    openAt?: string;
    openOn?: string;
    attributes?: string[];
    distance?: number;
    rating?: number;
    page?: number;
}

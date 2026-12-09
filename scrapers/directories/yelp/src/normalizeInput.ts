import type { ActiveFeature, ActorInput, ParsedSearchQuery, ReviewsSortBy, SearchSortBy, YelpLocaleCode } from './types.js';
import { mergeFilterPreset } from './config/filterPresets.js';
import { LOCALES, resolveLocale } from './config/locales.js';
import { getInitialGatewayCountry } from './config/gatewayLocales.js';
import { isApifyCloud } from './utils/searchEntry.js';

const QUERY_SEPARATOR = '::';

const ACTIVE_FEATURES: ActiveFeature[] = [
    'search',
    'details',
    'reviews',
    'photos',
    'category',
    'scrape',
    'events',
    'pipeline',
];

/** Legacy enable* flags in priority order (highest wins). */
const LEGACY_FLAG_TO_ACTIVE = [
    ['enableFullPipeline', 'pipeline'],
    ['enableBusinessDetails', 'details'],
    ['enableBusinessReviews', 'reviews'],
    ['enableBusinessPhotos', 'photos'],
    ['enableCategoryBrowse', 'category'],
    ['enableScrapeByUrl', 'scrape'],
    ['enableEvents', 'events'],
    ['enableBusinessSearch', 'search'],
] as const;

type LegacyFeatureFlag = (typeof LEGACY_FLAG_TO_ACTIVE)[number][0];

/** Parse "keyword :: location" search query strings. */
export function parseSearchQuery(raw: string): ParsedSearchQuery {
    const trimmed = raw.trim();
    const parts = trimmed.split(QUERY_SEPARATOR).map((p) => p.trim());
    if (parts.length >= 2) {
        return {
            keyword: parts[0] ?? '',
            location: parts.slice(1).join(QUERY_SEPARATOR).trim(),
            raw: trimmed,
        };
    }
    return { keyword: trimmed, location: '', raw: trimmed };
}

/** Expand searchQueries and keyword/location cross-product into normalized query strings. */
export function resolveSearchQueries(input: ActorInput): string[] {
    const fromQueries = (input.searchQueries ?? []).map((q) => q.trim()).filter(Boolean);

    const keywords = (input.searchKeywords ?? []).map((k) => k.trim()).filter(Boolean);
    const locations = (input.searchLocations ?? []).map((l) => l.trim()).filter(Boolean);

    const crossProduct: string[] = [];
    if (keywords.length && locations.length) {
        for (const keyword of keywords) {
            for (const location of locations) {
                crossProduct.push(`${keyword} ${QUERY_SEPARATOR} ${location}`);
            }
        }
    } else if (keywords.length) {
        crossProduct.push(...keywords);
    }

    return [...new Set([...fromQueries, ...crossProduct])];
}

function resolveLocaleCode(input: ActorInput): YelpLocaleCode {
    const code = (input.locale ?? 'US').toUpperCase();
    if (code in LOCALES) return code as YelpLocaleCode;
    resolveLocale(code);
    return 'US';
}

function isActiveFeature(value: unknown): value is ActiveFeature {
    return typeof value === 'string' && (ACTIVE_FEATURES as string[]).includes(value);
}

function readFeatureFlags(raw: ActorInput): Record<LegacyFeatureFlag, boolean> {
    return {
        enableFullPipeline: raw.enableFullPipeline ?? false,
        enableBusinessDetails: raw.enableBusinessDetails ?? false,
        enableBusinessReviews: raw.enableBusinessReviews ?? false,
        enableBusinessPhotos: raw.enableBusinessPhotos ?? false,
        enableCategoryBrowse: raw.enableCategoryBrowse ?? false,
        enableScrapeByUrl: raw.enableScrapeByUrl ?? false,
        enableEvents: raw.enableEvents ?? false,
        enableBusinessSearch: raw.enableBusinessSearch ?? true,
    };
}

/** Resolve active feature from checkboxes (highest-priority checked wins). */
function resolveActiveFeatureFromCheckboxes(raw: ActorInput): ActiveFeature {
    const flags = readFeatureFlags(raw);
    for (const [flag, feature] of LEGACY_FLAG_TO_ACTIVE) {
        if (flags[flag]) return feature;
    }
    return 'search';
}

/** Resolve the single active feature for this run. */
export function resolveActiveFeature(raw: ActorInput): ActiveFeature {
    if (isActiveFeature(raw.activeFeature)) {
        return raw.activeFeature;
    }
    return resolveActiveFeatureFromCheckboxes(raw);
}

/** Derive enable* flags from activeFeature (exactly one true). */
export function deriveFeatureFlags(activeFeature: ActiveFeature): Record<LegacyFeatureFlag, boolean> {
    return {
        enableFullPipeline: activeFeature === 'pipeline',
        enableBusinessDetails: activeFeature === 'details',
        enableBusinessReviews: activeFeature === 'reviews',
        enableBusinessPhotos: activeFeature === 'photos',
        enableCategoryBrowse: activeFeature === 'category',
        enableScrapeByUrl: activeFeature === 'scrape',
        enableEvents: activeFeature === 'events',
        enableBusinessSearch: activeFeature === 'search',
    };
}

export function getActiveFeatureKey(input: ActorInput): ActiveFeature {
    return input.activeFeature ?? resolveActiveFeature(input);
}

/** Map Apify console fields to internal normalized input with defaults and presets. */
export function normalizeInput(raw: ActorInput): ActorInput {
    const withPreset = mergeFilterPreset(raw);
    const locale = resolveLocaleCode(withPreset);
    const accessLocale =
        withPreset.accessLocale ?? (isApifyCloud() ? getInitialGatewayCountry() : locale);

    const searchQueries = resolveSearchQueries(withPreset);
    const pipelineQueries = (withPreset.pipelineQueries ?? [])
        .map((q) => q.trim())
        .filter(Boolean);

    const activeFeature = resolveActiveFeature(withPreset);
    const featureFlags = deriveFeatureFlags(activeFeature);

    return {
        ...withPreset,
        locale,
        accessLocale,
        activeFeature,
        ...featureFlags,
        maxItems: withPreset.maxItems ?? 10,
        includeEmailFromWebsite: withPreset.includeEmailFromWebsite ?? false,
        emailMaxContactPages: clamp(withPreset.emailMaxContactPages ?? 5, 1, 10),
        emailTimeoutSeconds: withPreset.emailTimeoutSeconds ?? 15,

        filterMinRating: withPreset.filterMinRating ?? 0,
        filterMaxRating: withPreset.filterMaxRating ?? 5,
        filterMinReviewCount: withPreset.filterMinReviewCount ?? 0,
        filterMaxReviewCount: withPreset.filterMaxReviewCount ?? 0,
        filterRequirePhone: withPreset.filterRequirePhone ?? false,
        filterRequireWebsite: withPreset.filterRequireWebsite ?? false,
        filterRequireEmail: withPreset.filterRequireEmail ?? false,
        filterExcludeClosed: withPreset.filterExcludeClosed ?? true,
        filterExcludeAds: withPreset.filterExcludeAds ?? false,
        filterCategoriesInclude: withPreset.filterCategoriesInclude ?? [],
        filterCategoriesExclude: withPreset.filterCategoriesExclude ?? [],
        filterMinCompletenessScore: withPreset.filterMinCompletenessScore ?? 0,
        filterPreset: withPreset.filterPreset ?? 'none',

        searchQueries,
        searchKeywords: withPreset.searchKeywords ?? [],
        searchLocations: withPreset.searchLocations ?? [],
        searchUrls: (withPreset.searchUrls ?? []).map((u) => u.trim()).filter(Boolean),
        searchMaxResultsPerQuery: clamp(withPreset.searchMaxResultsPerQuery ?? withPreset.maxItems ?? 10, 1, 240),
        searchPage: Math.max(1, withPreset.searchPage ?? 1),
        searchMaxPages: clamp(withPreset.searchMaxPages ?? 1, 1, 20),
        searchSort: (withPreset.searchSort ?? 'recommended') as SearchSortBy,
        searchCategory: withPreset.searchCategory ?? '',
        searchPrice: withPreset.searchPrice ?? '',
        searchOpenNow: withPreset.searchOpenNow ?? false,
        searchOpenAt: withPreset.searchOpenAt ?? '',
        searchOpenOn: withPreset.searchOpenOn ?? '',
        searchAttributes: withPreset.searchAttributes ?? [],
        searchDistance: withPreset.searchDistance ?? 0,
        searchRating: withPreset.searchRating ?? 0,
        searchEnrichContacts: withPreset.searchEnrichContacts ?? false,
        searchIncludeSponsored: withPreset.searchIncludeSponsored ?? true,

        businessUrls: (withPreset.businessUrls ?? []).map((u) => u.trim()).filter(Boolean),
        businessAliases: (withPreset.businessAliases ?? []).map((a) => a.trim()).filter(Boolean),
        encBizIds: (withPreset.encBizIds ?? []).map((id) => id.trim()).filter(Boolean),
        includeHours: withPreset.includeHours ?? true,
        includeAmenities: withPreset.includeAmenities ?? true,
        includePhotos: withPreset.includePhotos ?? false,
        includeMenu: withPreset.includeMenu ?? false,
        includeRatingDistribution: withPreset.includeRatingDistribution ?? true,
        includeSocialLinks: withPreset.includeSocialLinks ?? true,
        includeServiceArea: withPreset.includeServiceArea ?? false,
        includePaymentMethods: withPreset.includePaymentMethods ?? false,

        reviewsEncBizIds: (withPreset.reviewsEncBizIds ?? []).map((id) => id.trim()).filter(Boolean),
        reviewsBusinessUrls: (withPreset.reviewsBusinessUrls ?? []).map((u) => u.trim()).filter(Boolean),
        reviewsMaxPerBusiness: clamp(withPreset.reviewsMaxPerBusiness ?? 10, 1, 500),
        reviewsSortBy: (withPreset.reviewsSortBy ?? 'DATE_DESC') as ReviewsSortBy,
        reviewsFilterByRating: normalizeStarFilter(withPreset.reviewsFilterByRating),
        reviewsLanguage: withPreset.reviewsLanguage ?? 'en',
        reviewsMinConfidence: withPreset.reviewsMinConfidence ?? 'HIGH_CONFIDENCE',
        reviewsIncludeBusinessContact: withPreset.reviewsIncludeBusinessContact ?? true,
        reviewsDateFrom: withPreset.reviewsDateFrom ?? '',
        reviewsDateTo: withPreset.reviewsDateTo ?? '',
        reviewsMinWordCount: withPreset.reviewsMinWordCount ?? 0,
        reviewsKeywordsInclude: withPreset.reviewsKeywordsInclude ?? [],
        reviewsKeywordsExclude: withPreset.reviewsKeywordsExclude ?? [],
        reviewsEliteOnly: withPreset.reviewsEliteOnly ?? false,
        reviewsWithPhotosOnly: withPreset.reviewsWithPhotosOnly ?? false,
        reviewsWithTextOnly: withPreset.reviewsWithTextOnly ?? true,
        reviewsMinRating: withPreset.reviewsMinRating ?? 0,
        reviewsMaxRating: withPreset.reviewsMaxRating ?? 5,

        photosEncBizIds: (withPreset.photosEncBizIds ?? []).map((id) => id.trim()).filter(Boolean),
        photosBusinessUrls: (withPreset.photosBusinessUrls ?? []).map((u) => u.trim()).filter(Boolean),
        photosMaxPerBusiness: clamp(withPreset.photosMaxPerBusiness ?? 20, 1, 100),
        photosSortBy: withPreset.photosSortBy ?? 'newest',
        photosDateFrom: withPreset.photosDateFrom ?? '',
        photosDateTo: withPreset.photosDateTo ?? '',
        photosCategory: withPreset.photosCategory ?? '',
        photosWithCaptionOnly: withPreset.photosWithCaptionOnly ?? false,
        photosIncludeUserInfo: withPreset.photosIncludeUserInfo ?? false,
        photosIncludeBusinessContact: withPreset.photosIncludeBusinessContact ?? true,

        scrapeUrls: (withPreset.scrapeUrls ?? []).map((u) => u.trim()).filter(Boolean),
        scrapeExtractType: withPreset.scrapeExtractType ?? 'auto',
        scrapeMaxPages: Math.max(1, withPreset.scrapeMaxPages ?? 1),
        scrapeInheritFeatureFilters: withPreset.scrapeInheritFeatureFilters ?? true,

        categoryUrls: (withPreset.categoryUrls ?? []).map((u) => u.trim()).filter(Boolean),
        categoryNames: (withPreset.categoryNames ?? []).map((n) => n.trim()).filter(Boolean),
        categoryLocation: withPreset.categoryLocation?.trim() ?? '',
        categoryMaxBusinesses: clamp(withPreset.categoryMaxBusinesses ?? 50, 1, 240),
        categorySort: (withPreset.categorySort ?? 'recommended') as SearchSortBy,
        categoryPrice: withPreset.categoryPrice ?? '',
        categoryOpenNow: withPreset.categoryOpenNow ?? false,
        categoryAttributes: withPreset.categoryAttributes ?? [],
        categoryDistance: withPreset.categoryDistance ?? 0,
        categoryRating: withPreset.categoryRating ?? 0,
        categoryEnrichContacts: withPreset.categoryEnrichContacts ?? false,
        categoryIncludeSubcategories: withPreset.categoryIncludeSubcategories ?? true,

        eventsLocation: withPreset.eventsLocation?.trim() ?? '',
        eventsUrls: (withPreset.eventsUrls ?? []).map((u) => u.trim()).filter(Boolean),
        eventsMaxItems: clamp(withPreset.eventsMaxItems ?? 20, 1, 500),
        eventsDateFrom: withPreset.eventsDateFrom ?? '',
        eventsDateTo: withPreset.eventsDateTo ?? '',
        eventsFreeOnly: withPreset.eventsFreeOnly ?? false,
        eventsCategory: withPreset.eventsCategory ?? '',
        eventsSortBy: withPreset.eventsSortBy ?? 'date',
        eventsKeywordsInclude: withPreset.eventsKeywordsInclude ?? [],

        pipelineQueries,
        pipelineMaxBusinesses: clamp(withPreset.pipelineMaxBusinesses ?? 50, 1, 500),
        pipelineFetchReviews: withPreset.pipelineFetchReviews ?? false,
        pipelineReviewsMax: clamp(withPreset.pipelineReviewsMax ?? 5, 1, 500),
        pipelineIncludeEmail: withPreset.pipelineIncludeEmail ?? true,
    };
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function normalizeStarFilter(ratings: number[] | undefined): number[] {
    if (!ratings?.length) return [5, 4, 3, 2, 1];
    const valid = [...new Set(ratings.filter((r) => r >= 1 && r <= 5))].sort((a, b) => b - a);
    return valid.length ? valid : [5, 4, 3, 2, 1];
}

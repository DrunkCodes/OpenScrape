import { resolveAccessLocale } from './locales.js';
import type { SearchSortBy, YelpSearchFilterOptions } from '../types.js';

const SORT_PARAM: Record<SearchSortBy, string | undefined> = {
    recommended: undefined,
    rating: 'rating',
    review_count: 'review_count',
    distance: 'distance',
};

const PRICE_PARAM: Record<string, string | undefined> = {
    '': undefined,
    $: '1',
    $$: '2',
    $$$: '3',
    $$$$: '4',
};

const ATTRIBUTE_PARAM: Record<string, string> = {
    hot_and_new: 'hot_and_new',
    request_a_quote: 'request_a_quote',
    offers_delivery: 'offers_delivery',
    offers_takeout: 'offers_takeout',
    wheelchair_accessible: 'wheelchair_accessible',
    gender_neutral_restrooms: 'gender_neutral_restrooms',
};

const DAY_PARAM: Record<string, string> = {
    monday: 'mon',
    tuesday: 'tue',
    wednesday: 'wed',
    thursday: 'thu',
    friday: 'fri',
    saturday: 'sat',
    sunday: 'sun',
};

export interface BuildYelpSearchUrlParams {
    keyword: string;
    location: string;
    locale?: string;
    filters?: YelpSearchFilterOptions;
}

function applyYelpFiltersToSearchParams(
    searchParams: URLSearchParams,
    filters: YelpSearchFilterOptions,
): void {
    const sort = filters.sort ?? 'recommended';
    const sortValue = SORT_PARAM[sort];
    if (sortValue) searchParams.set('sortby', sortValue);

    if (filters.category?.trim()) {
        searchParams.set('cflt', filters.category.trim());
    }

    const price = filters.price ?? '';
    const priceValue = PRICE_PARAM[price];
    if (priceValue) searchParams.set('price', priceValue);

    if (filters.openNow) {
        searchParams.set('open_now', '1');
    }

    if (filters.openAt?.trim()) {
        searchParams.set('open_at', filters.openAt.trim());
    }

    if (filters.openOn?.trim()) {
        const dayKey = filters.openOn.trim().toLowerCase();
        const dayParam = DAY_PARAM[dayKey] ?? dayKey.slice(0, 3);
        searchParams.set('open_on', dayParam);
    }

    searchParams.delete('attrs');
    for (const attr of filters.attributes ?? []) {
        const param = ATTRIBUTE_PARAM[attr.trim().toLowerCase()] ?? attr.trim();
        if (param) searchParams.append('attrs', param);
    }

    if (filters.distance && filters.distance > 0) {
        searchParams.set('distance', String(Math.round(filters.distance * 1609.34)));
    } else {
        searchParams.delete('distance');
    }

    if (filters.rating && filters.rating > 0) {
        searchParams.set('rating', String(filters.rating));
    } else {
        searchParams.delete('rating');
    }

    const page = filters.page ?? 1;
    if (page > 1) {
        searchParams.set('start', String((page - 1) * 10));
    } else {
        searchParams.delete('start');
    }
}

/** Append Yelp-native filter query params to an existing category or search URL. */
export function appendYelpFiltersToUrl(url: string, filters: YelpSearchFilterOptions = {}): string {
    const parsed = new URL(url);
    applyYelpFiltersToSearchParams(parsed.searchParams, filters);
    return parsed.toString();
}

/** Convert a display category name to a Yelp /c/ path slug. */
export function categoryNameToSlug(name: string): string {
    return name
        .trim()
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/** Build a Yelp category browse URL from a display name and optional location. */
export function buildYelpCategoryUrlFromName(
    categoryName: string,
    location: string,
    locale?: string,
    filters?: YelpSearchFilterOptions,
): string {
    const localeConfig = resolveAccessLocale(locale);
    const slug = categoryNameToSlug(categoryName);
    const url = new URL(`${localeConfig.baseUrl}/c/${slug}`);
    if (location.trim()) {
        url.searchParams.set('find_loc', location.trim());
    }
    return appendYelpFiltersToUrl(url.toString(), filters);
}

/** Build a Yelp search URL with native filter query params. */
export function buildYelpSearchUrl(params: BuildYelpSearchUrlParams): string {
    const locale = resolveAccessLocale(params.locale);
    const filters = params.filters ?? {};
    const searchParams = new URLSearchParams();

    const keyword = params.keyword.trim();
    const location = params.location.trim();
    if (keyword) searchParams.set('find_desc', keyword);
    if (location) searchParams.set('find_loc', location);

    applyYelpFiltersToSearchParams(searchParams, filters);

    const qs = searchParams.toString();
    return qs ? `${locale.baseUrl}/search?${qs}` : `${locale.baseUrl}/search`;
}

/** Map ActorInput search fields to YelpSearchFilterOptions. */
export function searchFiltersFromInput(input: {
    searchSort?: SearchSortBy;
    searchCategory?: string;
    searchPrice?: string;
    searchOpenNow?: boolean;
    searchOpenAt?: string;
    searchOpenOn?: string;
    searchAttributes?: string[];
    searchDistance?: number;
    searchRating?: number;
    searchPage?: number;
}): YelpSearchFilterOptions {
    return {
        sort: input.searchSort,
        category: input.searchCategory,
        price: input.searchPrice,
        openNow: input.searchOpenNow,
        openAt: input.searchOpenAt,
        openOn: input.searchOpenOn,
        attributes: input.searchAttributes,
        distance: input.searchDistance,
        rating: input.searchRating,
        page: input.searchPage,
    };
}

/** Map category browse filter fields (mirrors search vocabulary). */
export function categoryFiltersFromInput(input: {
    categorySort?: SearchSortBy;
    categoryPrice?: string;
    categoryOpenNow?: boolean;
    categoryAttributes?: string[];
    categoryDistance?: number;
    categoryRating?: number;
}): YelpSearchFilterOptions {
    return {
        sort: input.categorySort,
        price: input.categoryPrice,
        openNow: input.categoryOpenNow,
        attributes: input.categoryAttributes,
        distance: input.categoryDistance,
        rating: input.categoryRating,
    };
}

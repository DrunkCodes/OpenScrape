import type { ActorInput, AmazonCountryCode, ReviewsSortBy, ReviewsStarRating, SearchSortBy } from './types.js';
import { extractAsinFromUrl } from './utils/parsing.js';

const SORT_MAP: Record<string, SearchSortBy> = {
    relevance: 'RELEVANCE',
    'price-asc': 'LOWEST_PRICE',
    'price-desc': 'HIGHEST_PRICE',
    'review-rank': 'REVIEWS',
    'date-desc': 'NEWEST',
};

const COUNTRY_ALIASES: Record<string, AmazonCountryCode> = {
    UK: 'GB',
    AT: 'DE',
    CH: 'DE',
    LU: 'FR',
};

const STAR_FILTER_MAP: Record<number, ReviewsStarRating> = {
    0: 'ALL',
    1: '1_STARS',
    2: '2_STARS',
    3: '3_STARS',
    4: '4_STARS',
    5: '5_STARS',
};

/** Map DETAILED_PLAN input fields to legacy internal field names. */
export function normalizeInput(input: ActorInput): ActorInput {
    const country = resolveCountry(input.country ?? input.searchCountry ?? 'US');

    const searchKeywords = input.searchKeywords?.length
        ? input.searchKeywords
        : input.searchKeyword
          ? [input.searchKeyword]
          : [];

    const productAsins = [
        ...(input.productAsins ?? []),
        ...parseAsinArray(input.detailsAsins),
        ...parseAsinArray(input.offersAsins),
    ];

    const detailsAsins =
        input.detailsAsins ??
        (input.productAsins?.length ? input.productAsins.join(',') : undefined) ??
        (input.enableProductDetails && productAsins.length ? [...new Set(productAsins)].join(',') : undefined);

    const offersAsins =
        input.offersAsins ??
        (input.enableProductOffers && input.productAsins?.length
            ? input.productAsins.join(',')
            : undefined);

    const reviewsAsin =
        input.reviewsAsin ??
        (input.reviewsAsins?.length ? input.reviewsAsins[0] : undefined) ??
        (input.productAsins?.length ? input.productAsins[0] : undefined);

    const scrapeUrl =
        input.scrapeUrl ??
        (input.scrapeUrls?.length ? input.scrapeUrls[0] : undefined);

    const bestSellersCategory =
        input.bestSellersCategory ??
        input.bestSellerCategoryUrls?.[0] ??
        input.bestSellerCategoryIds?.[0];

    return {
        ...input,
        country,
        searchKeyword: searchKeywords[0] ?? input.searchKeyword,
        searchKeywords,
        searchAmount: input.searchMaxResultsPerKeyword ?? input.searchAmount ?? 10,
        searchCountry: country,
        searchSortBy: input.searchSort ? SORT_MAP[input.searchSort] : input.searchSortBy,
        detailsAsins,
        detailsCountry: country,
        productAsins: input.productAsins ?? parseAsinArray(detailsAsins),
        productUrls: input.productUrls ?? [],
        offersAsins,
        offersCountry: country,
        reviewsAsin,
        reviewsAsins: input.reviewsAsins ?? (reviewsAsin ? [reviewsAsin] : []),
        reviewsAmount: input.reviewsMaxPerProduct ?? input.reviewsAmount ?? 10,
        reviewsCountry: country,
        reviewsSortBy: mapReviewsSort(input),
        reviewsStarRating:
            input.reviewsStarRating ??
            (input.reviewsFilterByStar !== undefined ? STAR_FILTER_MAP[input.reviewsFilterByStar] : undefined),
        scrapeUrl,
        scrapeUrls: input.scrapeUrls ?? (scrapeUrl ? [scrapeUrl] : []),
        scrapeUrlCountry: country,
        bestSellersCategory,
        bestSellersAmount: input.bestSellerMaxProducts ?? input.bestSellersAmount ?? 50,
        bestSellersCountry: country,
        dealsCountry: country,
        dealsAmount: input.dealsMaxProducts ?? input.dealsAmount ?? 50,
    };
}

export function resolveCountry(country: string): AmazonCountryCode {
    const upper = country.toUpperCase();
    const aliased = COUNTRY_ALIASES[upper] ?? upper;
    return aliased as AmazonCountryCode;
}

function mapReviewsSort(input: ActorInput): ReviewsSortBy | undefined {
    const sort = input.reviewsSort ?? input.reviewsSortBy;
    if (sort === 'helpful' || sort === 'TOP_REVIEWS') return 'TOP_REVIEWS';
    if (sort === 'recent' || sort === 'MOST_RECENT') return 'MOST_RECENT';
    return undefined;
}

function parseAsinArray(value: string | string[] | undefined): string[] {
    if (!value) return [];
    if (Array.isArray(value)) {
        return value.map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z0-9]{10}$/.test(s));
    }
    return value
        .split(/[,\s]+/)
        .map((s) => s.trim().toUpperCase())
        .filter((s) => /^[A-Z0-9]{10}$/.test(s));
}

export function asinsFromInput(input: ActorInput): string[] {
    const fromAsins = parseAsinArray(input.productAsins ?? input.detailsAsins);
    const fromUrls = (input.productUrls ?? [])
        .map((url) => extractAsinFromUrl(url))
        .filter((asin): asin is string => Boolean(asin));
    return [...new Set([...fromAsins, ...fromUrls])];
}

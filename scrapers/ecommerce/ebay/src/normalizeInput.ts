import type {
    ActorInput,
    BuyingFormat,
    EbayCountryCode,
    SearchCondition,
    SearchSortBy,
    ShowOnlyFilter,
} from './types.js';
import { resolveCountry } from './config/countries.js';
import { extractItemIdFromUrl, parseEpidList, parseItemIdList, parseSellerUsernameList } from './utils/parsing.js';

const SORT_MAP: Record<string, SearchSortBy> = {
    'best-match': 'best_match',
    'price-asc': 'price_lowest',
    'price-desc': 'price_highest',
    'ending-soonest': 'ending_soonest',
    'newly-listed': 'newly_listed',
    distance: 'distance',
};

const CONDITION_MAP: Record<string, SearchCondition> = {
    all: 'all',
    new: 'new',
    used: 'used',
    'not-specified': 'not_specified',
    'for-parts': 'for_parts',
};

const BUYING_FORMAT_MAP: Record<string, BuyingFormat | undefined> = {
    all: undefined,
    auction: 'auction',
    'buy-it-now': 'buy_it_now',
    'best-offer': 'accepts_offers',
    classified: 'classified',
};

const SHOW_ONLY_MAP: Record<string, ShowOnlyFilter> = {
    'free-shipping': 'free_shipping',
    'returns-accepted': 'returns_accepted',
    'authorized-seller': 'authorized_seller',
    deals: 'deals',
    completed: 'completed_items',
    sold: 'sold_items',
};

export function normalizeInput(input: ActorInput): ActorInput {
    const country = resolveCountry(input.country ?? input.searchCountry ?? 'US');

    const searchKeywords = input.searchKeywords?.length
        ? input.searchKeywords
        : input.searchKeyword
          ? [input.searchKeyword]
          : [];

    const itemIds = parseItemIdList(input.itemIds);

    const scrapeUrl =
        input.scrapeUrl ??
        (input.scrapeUrls?.length ? input.scrapeUrls[0] : undefined);

    const searchSort = input.searchSort ? SORT_MAP[input.searchSort] : input.searchSortBy;
    const searchCondition = input.searchCondition ? CONDITION_MAP[input.searchCondition] : undefined;
    const searchBuyingFormat = input.searchBuyingFormat
        ? BUYING_FORMAT_MAP[input.searchBuyingFormat]
        : undefined;
    const searchShowOnly = (input.searchShowOnly ?? [])
        .map((value) => SHOW_ONLY_MAP[value])
        .filter(Boolean) as ShowOnlyFilter[];

    return {
        ...input,
        country,
        searchKeyword: searchKeywords[0] ?? input.searchKeyword,
        searchKeywords,
        searchMaxResults: input.searchMaxResultsPerKeyword ?? input.searchMaxResults ?? 10,
        searchCountry: country,
        searchSortBy: searchSort,
        searchSort: input.searchSort,
        searchCondition: searchCondition as ActorInput['searchCondition'],
        searchBuyingFormat: searchBuyingFormat as ActorInput['searchBuyingFormat'],
        searchShowOnly: searchShowOnly as unknown as string[],
        itemIds: [...new Set(itemIds)],
        productUrls: input.productUrls ?? [],
        detailsCountry: country,
        sellerUsernames: parseSellerUsernameList(input.sellerUsernames),
        includeSellerProducts: input.includeSellerProducts ?? true,
        sellerProductsMaxResults: input.sellerProductsMaxResults ?? 20,
        sellerProfileCountry: country,
        feedbackMaxPerSeller: input.feedbackMaxPerSeller ?? 10,
        feedbackPage: input.feedbackPage ?? 1,
        feedbackMaxPages: input.feedbackMaxPages ?? 5,
        feedbackProductId: input.feedbackProductId?.trim() || undefined,
        feedbackFilterRating: input.feedbackFilterRating ?? 'all',
        feedbackPeriod: input.feedbackPeriod ?? 'all',
        feedbackCountry: country,
        scrapeUrl,
        scrapeUrls: input.scrapeUrls ?? (scrapeUrl ? [scrapeUrl] : []),
        scrapeUrlCountry: country,
        categoryIds: input.categoryIds ?? [],
        categoryUrls: input.categoryUrls ?? [],
        categoryQuery: input.categoryQuery?.trim() ?? '',
        categoryPage: input.categoryPage ?? 1,
        categoryMaxPages: input.categoryMaxPages ?? 5,
        categoryMaxProducts: input.categoryMaxProducts ?? 50,
        categoryCountry: country,
        dealsCountry: country,
        dealsAmount: input.dealsMaxProducts ?? input.dealsAmount ?? 50,
        dealsOffset: input.dealsOffset ?? 0,
        catalogEpids: parseEpidList(input.catalogEpids),
        catalogUrls: input.catalogUrls ?? [],
        catalogCountry: country,
    };
}

export function itemIdsFromInput(input: ActorInput): string[] {
    const fromIds = parseItemIdList(input.itemIds);
    const fromUrls = (input.productUrls ?? [])
        .map((url) => extractItemIdFromUrl(url))
        .filter((itemId): itemId is string => Boolean(itemId));
    return [...new Set([...fromIds, ...fromUrls])];
}

export function resolveEbayCountry(country: string): EbayCountryCode {
    return resolveCountry(country);
}

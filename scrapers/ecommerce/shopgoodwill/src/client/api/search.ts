/**
 * Search collection — keyword search, browse feeds, and completed auctions.
 * Request/response shapes follow the marketplace's own catalog structure.
 * Pages come back in fixed batches of 40; `page` (1-based) advances the window.
 */

import type { SgwClient } from '../sgwClient.js';
import { jitterDelay } from '../../utils/concurrency.js';

// ─── Raw response shapes ────────────────────────────────────────

export interface SearchItemRaw {
    itemId: number;
    title: string;
    currentPrice: number;
    buyNowPrice?: number | null;
    startingPrice?: number | null;
    minimumBid?: number | null;
    imageURL?: string;
    imageUrl?: string;
    galleryURL?: string;
    gallery?: unknown;
    endTime?: string;
    startTime?: string;
    remainingTime?: string;
    numBids?: number;
    views?: number;
    watchersCount?: number;
    watchCount?: number;
    status?: string;
    categoryId?: number;
    categoryName?: string;
    catFullName?: string;
    catParentList?: string;
    catLevelNum?: number;
    sellerId?: number;
    sellerName?: string;
    sellerCompanyName?: string;
    sellerLocation?: string;
    sellerRating?: number;
    sellerItemsCount?: number;
    shortDescription?: string;
    description?: string | null;
    condition?: string;
    itemLocation?: string;
    goodwillRegion?: string;
    shippingPrice?: number;
    itemQuantity?: number;
    quantity?: number;
    estimatedRetailPrice?: number;
    discountedBuyNowPrice?: number;
    listingType?: number;
    isStock?: boolean;
    discount?: number;
    itemfeatured?: boolean;
    featured?: boolean;
    partNumber?: string;
    highBidder?: string;
    soldAt?: string;
    [key: string]: unknown;
}

export interface SearchResponseRaw {
    searchResultItemList?: SearchItemRaw[];
    searchResults?: {
        items?: SearchItemRaw[];
        itemCount?: number;
        [key: string]: unknown;
    };
    totalCount?: number;
    maxTotalRecords?: number;
    errorMessage?: string;
    [key: string]: unknown;
}

// ─── Request model (matches the marketplace catalog structure) ──

export interface SearchRequest {
    searchText?: string;
    lowPrice?: number;
    highPrice?: number;
    sortColumn?: number;
    sortDescending?: boolean;
    /** 1-based page window; the catalog returns fixed batches of 40. */
    page?: number;
    pageSize?: number;
    savedSearchId?: number;
    useBuyerPrefs?: boolean;
    searchBuyNowOnly?: string;
    searchPickupOnly?: boolean;
    searchNoPickupOnly?: boolean;
    searchOneCentShippingOnly?: boolean;
    searchDescriptions?: boolean;
    searchClosedAuctions?: boolean;
    closedAuctionEndingDate?: string;
    closedAuctionDaysBack?: number;
    searchCanadaShipping?: boolean;
    searchInternationalShippingOnly?: boolean;
    searchUSOnlyShipping?: boolean;
    categoryLevelNo?: number;
    catIds?: string;
    selectedCategoryIds?: string;
    selectedSellerIds?: string;
    partNumber?: string;
    isWeddingCatagory?: boolean;
    isMultipleCategoryIds?: boolean;
    isFromHeaderMenuTab?: boolean;
    layout?: string;
    isFromHomePage?: boolean;
}

// ─── Sort column constants ──────────────────────────────────────

export const SortColumn = {
    EndingDate: 1,
    Title: 2,
    NumberOfBids: 3,
    BidPrice: 4,
    NewlyListed: 5,
} as const;

/** Fixed page size the catalog returns. */
export const PAGE_SIZE = 40;

// ─── Collection paths ───────────────────────────────────────────

const SEARCH_PATH = '/api/Search/ItemListing';

/** Normalize the two known response wrapper shapes. */
function extractItems(response: SearchResponseRaw): { items: SearchItemRaw[]; total: number | null } {
    if (response.searchResultItemList) {
        return {
            items: response.searchResultItemList,
            total: response.totalCount ?? response.maxTotalRecords ?? null,
        };
    }
    if (response.searchResults?.items) {
        return {
            items: response.searchResults.items,
            total: response.searchResults.itemCount ?? response.totalCount ?? null,
        };
    }
    return { items: [], total: null };
}

/** Execute one page of a keyword / filtered search on a stable session. */
export async function searchItems(
    client: SgwClient,
    request: SearchRequest,
    sessionSeed = 'main',
): Promise<{ items: SearchItemRaw[]; total: number | null }> {
    const body = buildSearchBody(request);
    const response = await client.postJsonWithSession<SearchResponseRaw>(SEARCH_PATH, body, sessionSeed);
    return extractItems(response);
}

/**
 * Fetch one page with protection against transient empty responses.
 *
 * The catalog occasionally returns a blank page for a perfectly valid query.
 * When `allowEmptyRetry` is set (we have collected nothing yet), retry after a
 * short pause — the final attempt falls back to the marketplace's default sort
 * in case the requested sort index was momentarily unavailable.
 */
export async function searchItemsWithRetry(
    client: SgwClient,
    request: SearchRequest,
    options: { allowEmptyRetry?: boolean; sessionSeed?: string } = {},
): Promise<{ items: SearchItemRaw[]; total: number | null; attempts: number }> {
    const maxAttempts = options.allowEmptyRetry ? 3 : 1;
    const seed = options.sessionSeed ?? 'main';
    let current = request;
    let last: { items: SearchItemRaw[]; total: number | null } = { items: [], total: null };
    let attemptsUsed = 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        attemptsUsed = attempt;
        last = await searchItems(client, current, seed);
        if (last.items.length > 0 || attempt === maxAttempts) break;

        await jitterDelay(900);
        if (attempt === maxAttempts - 1 && current.sortColumn !== SortColumn.EndingDate) {
            // Final attempt: fall back to the marketplace's default sort.
            current = { ...current, sortColumn: SortColumn.EndingDate, sortDescending: false };
        }
    }

    return { ...last, attempts: attemptsUsed };
}

/** Browse the featured gallery feed. */
export async function browseGallery(
    client: SgwClient,
    maxResults: number,
    categories?: string,
): Promise<{ items: SearchItemRaw[]; total: number | null }> {
    return searchItems(client, {
        page: 1,
        isFromHeaderMenuTab: true,
        sortColumn: SortColumn.EndingDate,
        sortDescending: false,
        catIds: categories ?? '',
        selectedCategoryIds: categories ?? '',
        ...(maxResults ? {} : {}),
    });
}

/** Browse the newest-listed feed. */
export async function browseNew(
    client: SgwClient,
    maxResults: number,
    categories?: string,
): Promise<{ items: SearchItemRaw[]; total: number | null }> {
    return searchItems(client, {
        page: 1,
        sortColumn: SortColumn.NewlyListed,
        sortDescending: true,
        catIds: categories ?? '',
        selectedCategoryIds: categories ?? '',
        ...(maxResults ? {} : {}),
    });
}

/**
 * Completed / sold auctions — used for market comps and sell-through analysis.
 * When seller IDs are provided, comps are scoped to those sellers' closed auctions.
 */
export async function completedAuctions(
    client: SgwClient,
    options: {
        daysBack: number;
        pageNo: number;
        keywords?: string;
        sellerIds?: string;
        lowPrice?: number;
        highPrice?: number;
        allowEmptyRetry?: boolean;
        sessionSeed?: string;
    },
): Promise<{ items: SearchItemRaw[]; total: number | null; attempts: number }> {
    const today = new Date();
    const dateStr = `${today.getMonth() + 1}/${today.getDate()}/${today.getFullYear()}`;
    return searchItemsWithRetry(
        client,
        {
            searchText: options.keywords ?? '',
            searchClosedAuctions: true,
            closedAuctionEndingDate: dateStr,
            closedAuctionDaysBack: options.daysBack,
            page: options.pageNo,
            lowPrice: options.lowPrice,
            highPrice: options.highPrice,
            selectedSellerIds: options.sellerIds ?? '',
            catIds: '',
        },
        { allowEmptyRetry: options.allowEmptyRetry, sessionSeed: options.sessionSeed },
    );
}

// ─── Body builder ───────────────────────────────────────────────

function buildSearchBody(request: SearchRequest): SearchRequest {
    const today = new Date();
    const dateStr = `${today.getMonth() + 1}/${today.getDate()}/${today.getFullYear()}`;

    return {
        searchText: request.searchText ?? '',
        lowPrice: request.lowPrice ?? 0,
        highPrice: request.highPrice ?? 999_999,
        sortColumn: request.sortColumn ?? SortColumn.EndingDate,
        sortDescending: request.sortDescending ?? false,
        page: request.page ?? 1,
        pageSize: request.pageSize ?? PAGE_SIZE,
        savedSearchId: request.savedSearchId ?? 0,
        useBuyerPrefs: request.useBuyerPrefs ?? true,
        searchBuyNowOnly: request.searchBuyNowOnly ?? '',
        searchPickupOnly: request.searchPickupOnly ?? false,
        searchNoPickupOnly: request.searchNoPickupOnly ?? false,
        searchOneCentShippingOnly: request.searchOneCentShippingOnly ?? false,
        searchDescriptions: request.searchDescriptions ?? false,
        searchClosedAuctions: request.searchClosedAuctions ?? false,
        closedAuctionEndingDate: request.closedAuctionEndingDate ?? dateStr,
        closedAuctionDaysBack: request.closedAuctionDaysBack ?? 7,
        searchCanadaShipping: request.searchCanadaShipping ?? false,
        searchInternationalShippingOnly: request.searchInternationalShippingOnly ?? false,
        searchUSOnlyShipping: request.searchUSOnlyShipping ?? false,
        categoryLevelNo: request.categoryLevelNo ?? 1,
        catIds: request.catIds ?? '',
        selectedCategoryIds: request.selectedCategoryIds ?? '',
        selectedSellerIds: request.selectedSellerIds ?? '',
        partNumber: request.partNumber ?? '',
        isWeddingCatagory: request.isWeddingCatagory ?? false,
        isMultipleCategoryIds: request.isMultipleCategoryIds ?? false,
        isFromHeaderMenuTab: request.isFromHeaderMenuTab ?? false,
        layout: request.layout ?? 'grid',
        isFromHomePage: request.isFromHomePage ?? false,
    };
}

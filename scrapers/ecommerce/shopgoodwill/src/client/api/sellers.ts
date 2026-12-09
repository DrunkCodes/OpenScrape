/**
 * Seller (Goodwill region) catalog — profile stats and full closet inventory.
 */

import type { SgwClient } from '../sgwClient.js';
import { searchItemsWithRetry, SortColumn, type SearchItemRaw } from './search.js';

export interface SellerProfileRaw {
    sellerId?: number;
    companyName?: string | null;
    city?: string | null;
    state?: string | null;
    street?: string | null;
    zip?: string | null;
    missionStatement?: string | null;
    returnPolicy?: string | null;
    customerService?: string | null;
}

/**
 * Fetch a seller's public profile (Goodwill region info).
 */
export async function getSellerProfile(client: SgwClient, sellerId: string): Promise<SellerProfileRaw | null> {
    try {
        const profile = await client.getJson<SellerProfileRaw>(
            `/api/Seller/GetSellerInfo/${encodeURIComponent(sellerId)}`,
        );
        return profile ?? null;
    } catch {
        return null;
    }
}

/**
 * Collect one page of a seller's live closet inventory.
 */
export async function getSellerListings(
    client: SgwClient,
    options: {
        sellerId: string;
        pageNo: number;
        categories?: string;
        lowPrice?: number;
        highPrice?: number;
        allowEmptyRetry?: boolean;
        sessionSeed?: string;
    },
): Promise<{ items: SearchItemRaw[]; total: number | null; attempts: number }> {
    return searchItemsWithRetry(
        client,
        {
            searchText: '',
            page: options.pageNo,
            sortColumn: SortColumn.EndingDate,
            sortDescending: false,
            selectedSellerIds: options.sellerId,
            catIds: options.categories ?? '',
            selectedCategoryIds: options.categories ?? '',
            lowPrice: options.lowPrice,
            highPrice: options.highPrice,
        },
        { allowEmptyRetry: options.allowEmptyRetry, sessionSeed: options.sessionSeed },
    );
}

/**
 * Sum a seller's live inventory count (single probe page reports the total).
 */
export async function getSellerItemsCount(client: SgwClient, sellerId: string): Promise<number | null> {
    const result = await getSellerListings(client, { sellerId, pageNo: 1, allowEmptyRetry: true });
    return result.total;
}

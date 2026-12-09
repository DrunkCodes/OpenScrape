/**
 * Full item detail collection — extends search rows with description,
 * gallery, keyword tags, and shipping/pickup information.
 */

import type { SgwClient } from '../sgwClient.js';

export interface ItemDetailRaw {
    itemId: number;
    title?: string;
    /** Full HTML description. Condition / brand / size lines are parsed out of it. */
    description?: string;
    keyWords?: string;
    imageServer?: string;
    /** `;`-separated image paths (relative to imageServer, backslash separators). */
    imageUrlString?: string;
    thumbnailUrlString?: string;
    categoryParentList?: string;
    category?: number | string;
    subcategory?: string;
    currentPrice?: number;
    buyNowPrice?: number;
    startingPrice?: number;
    minimumBid?: number;
    discountedBuyNowPrice?: number;
    numberOfBids?: number;
    bidIncrement?: number;
    shippingPrice?: number;
    defaultShippingPrice?: number;
    handlingPrice?: number;
    isReserveMet?: boolean;
    reserve?: number;
    quantity?: number;
    maxQuantity?: number;
    isAuction?: boolean;
    isStock?: boolean;
    pickupOnly?: boolean;
    storePickupOnly?: boolean;
    noCombineShipping?: boolean;
    startTime?: string;
    endTime?: string;
    remainingTime?: string;
    listingType?: number;
    discount?: number;
    itemPartNumber?: string;
    sellerId?: number;
    sellerCompanyName?: string;
    sellerLandingPageName?: string;
    sellerShipperName?: string;
    shippingPolicy?: string;
    pickupCity?: string;
    pickupState?: string;
    pickupStreet?: string;
    pickupZip?: string;
    pickupHours?: string;
    seller?: Record<string, unknown>;
    images?: Array<Record<string, unknown>>;
    [key: string]: unknown;
}

/**
 * Fetch full details for a single listing by ID.
 * The detail record is addressed by a path parameter.
 */
export async function getItemDetail(
    client: SgwClient,
    itemId: number,
    sessionSeed = 'main',
): Promise<ItemDetailRaw> {
    return client.getJson<ItemDetailRaw>(
        `/api/ItemDetail/GetItemDetailModelByItemId/${encodeURIComponent(String(itemId))}`,
        undefined,
        sessionSeed,
    );
}

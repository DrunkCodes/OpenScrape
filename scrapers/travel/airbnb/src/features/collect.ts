/**
 * Collection flows.
 *
 * One flow per input section:
 *  - markets → listing rows for each market
 *  - listing documents → owner / capacity / rating extras for a listing
 *  - links → listing rows for links supplied by the user
 *
 * A run is dominated by follow-up lookups, so each flow works on several items
 * at once through `runPool`. The shared `Pacer` on the client keeps the overall
 * pace steady regardless of how many workers are active, which means concurrency
 * changes how long a run takes, never what it exports.
 *
 * Rows are returned to the runner, which streams them to the dataset the moment
 * they are final, so memory stays flat on long runs.
 */

import { CollectionError, type CollectionClient } from '../client.js';
import {
    normalizeListingDocument,
    readMarketPage,
    type ListingContext,
    type MarketPage,
} from '../parsers/listing.js';
import { mergeListing } from '../utils/filters.js';
import { intFromEnv, runPool } from '../utils/pool.js';
import { LogMessages, safeErrorMessage } from '../utils/safeLog.js';
import type { ListingRecord, NormalizedInput, RoomType, RunContext } from '../types.js';

/** Room type filters the market understands. */
const ROOM_TYPE_LABEL: Record<RoomType, string> = {
    entire_home: 'Entire home/apt',
    private_room: 'Private room',
    shared_room: 'Shared room',
};

/** How many follow-ups are in flight at once. Higher finishes a run sooner. */
const COLLECTION_CONCURRENCY = intFromEnv('COLLECTION_CONCURRENCY', 10);

/**
 * How many of a market's continuations are read side by side. Shares the run's
 * overall concurrency budget with the other flows.
 */
const MARKET_PAGE_CONCURRENCY = Math.max(1, Math.min(COLLECTION_CONCURRENCY, 6));

/** How many markets of a multi-market run are worked on at once. */
export const MARKET_LEVEL_CONCURRENCY = Math.max(1, Math.min(COLLECTION_CONCURRENCY, 5));

/**
 * How many markets have their owner-attribution waves worked on side by side.
 * Each wave's lookups also share the run-wide pool, so this multiplies against
 * it only through the shared spacing budget — never past what the source allows.
 */
export const HOST_SECTION_CONCURRENCY = Math.max(1, Math.min(COLLECTION_CONCURRENCY, 3));

const DETAIL_LOOKUP_CAP = Math.max(0, Number.parseInt(process.env.HOST_DETAILS_MAX_PER_RUN ?? '300', 10) || 300);

/** Safety valve on how deep a single market is followed. */
const MARKET_PAGE_CAP = intFromEnv('MARKET_PASSES_MAX', 25);

/** Run-wide allowance of follow-up listing lookups. */
export function detailLookupBudget(): number {
    return DETAIL_LOOKUP_CAP;
}

/** Stop following a market after this many rounds add nothing new. */
const EMPTY_ROUND_LIMIT = 2;

/** Extra tries when a market document comes back without any listing rows. */
const EMPTY_PAGE_RETRIES = 2;

/** Used to size a widening round so a market is not widened much past the ask. */
const EXPECTED_LISTINGS_PER_ROUND = 15;

export function buildMarketRequest(market: string, input: NormalizedInput, cursor?: string): string {
    const params = new URLSearchParams();
    params.set('query', market);
    params.set('checkin', input.checkIn);
    params.set('checkout', input.checkOut);
    params.set('adults', String(input.adults));
    // Pin locale pricing so currency and schema stay stable across connections.
    params.set('currency', 'USD');
    for (const roomType of input.roomTypes) params.append('room_types[]', ROOM_TYPE_LABEL[roomType]);
    if (cursor) params.set('cursor', cursor);

    return `https://www.airbnb.com/s/${encodeURIComponent(market)}/homes?${params.toString()}`;
}

export function listingContext(market: string, input: NormalizedInput): ListingContext {
    return { market, checkIn: input.checkIn, checkOut: input.checkOut };
}

export function listingRequest(listingId: string): string {
    return `https://www.airbnb.com/rooms/${listingId}`;
}

/** One market document, retried a couple of times if it arrives without rows. */
async function fetchMarketPage(
    market: string,
    input: NormalizedInput,
    client: CollectionClient,
    cursor?: string,
): Promise<MarketPage> {
    let page: MarketPage = { listings: [], cursors: [] };
    for (let attempt = 0; attempt <= EMPTY_PAGE_RETRIES; attempt += 1) {
        const body = await client.getDocument(buildMarketRequest(market, input, cursor));
        page = readMarketPage(body, listingContext(market, input));
        if (page.listings.length) break;
    }
    return page;
}

/**
 * Collect listing rows for one market, working through the market's own
 * continuations — including the sibling ones it offers — until `target` rows are
 * available, the market runs out, or the page budget is spent.
 */
export async function collectMarket(
    market: string,
    input: NormalizedInput,
    client: CollectionClient,
    ctx: RunContext,
    target: number,
): Promise<ListingRecord[]> {
    ctx.log.info(LogMessages.marketStart(market));
    const collected: ListingRecord[] = [];
    const seen = new Set<string>();
    const seenCursors = new Set<string>();
    const frontier: string[] = [];
    let basePending = true;
    let pages = 0;
    let emptyRounds = 0;

    /**
     * Next continuation to widen, `undefined` for the market's first view, or
     * `null` once there is nothing left to widen.
     */
    const takeCursor = (): string | undefined | null => {
        while (frontier.length) {
            const next = frontier.shift() as string;
            if (seenCursors.has(next)) continue;
            seenCursors.add(next);
            return next;
        }
        if (basePending) {
            basePending = false;
            return undefined;
        }
        return null;
    };

    while (pages < MARKET_PAGE_CAP && collected.length < target && ctx.canContinue()) {
        const remaining = target - collected.length;
        const batchLimit = Number.isFinite(target)
            ? Math.max(1, Math.min(MARKET_PAGE_CONCURRENCY, Math.ceil(remaining / EXPECTED_LISTINGS_PER_ROUND)))
            : MARKET_PAGE_CONCURRENCY;

        const batch: Array<string | undefined> = [];
        while (batch.length < batchLimit) {
            const cursor = takeCursor();
            if (cursor === null) break;
            batch.push(cursor);
        }
        if (!batch.length) break;
        pages += batch.length;

        const results = await Promise.all(
            batch.map((cursor) => fetchMarketPage(market, input, client, cursor)),
        );

        let fresh = 0;
        for (const page of results) {
            for (const cursor of page.cursors) {
                if (!seenCursors.has(cursor) && !frontier.includes(cursor)) frontier.push(cursor);
            }
            for (const listing of page.listings) {
                if (seen.has(listing.listingId)) continue;
                seen.add(listing.listingId);
                collected.push(listing);
                fresh += 1;
            }
        }

        if (fresh === 0) {
            emptyRounds += 1;
            if (emptyRounds >= EMPTY_ROUND_LIMIT) break;
        } else {
            emptyRounds = 0;
        }
    }

    ctx.log.info(LogMessages.marketComplete(market, collected.length));
    return collected;
}

/**
 * Attach owner attribution and extra signals to listings that are missing them.
 * Returns the number of listings that were enriched.
 */export async function attachListingDetails(
    listings: ListingRecord[],
    market: string,
    input: NormalizedInput,
    client: CollectionClient,
    ctx: RunContext,
): Promise<number> {
    const targets = listings.filter((listing) => !listing.hostId).slice(0, DETAIL_LOOKUP_CAP);
    if (!targets.length) return 0;

    ctx.log.info(LogMessages.hostEnrich(targets.length));
    let enriched = 0;

    await runPool(targets, COLLECTION_CONCURRENCY, async (listing) => {
        if (!ctx.canContinue()) return;
        try {
            const body = await client.getDocument(listingRequest(listing.listingId));
            const details = normalizeListingDocument(body, listing.listingId, listingContext(market, input));
            if (details) {
                Object.assign(listing, mergeListing(listing, details));
                enriched += 1;
            }
        } catch {
            ctx.log.warning(LogMessages.hostEnrichFailed(listing.listingId));
        }
    });

    return enriched;
}

/** Turn a detail payload into a full listing row for the links section. */
function asListingRecord(
    details: Partial<ListingRecord>,
    listingId: string,
    input: NormalizedInput,
): ListingRecord {
    return {
        type: 'listing',
        listingId,
        title: details.title ?? `Listing ${listingId}`,
        url: `https://www.airbnb.com/rooms/${listingId}`,
        city: details.city ?? null,
        neighborhood: details.neighborhood ?? null,
        location: details.location ?? null,
        latitude: details.latitude ?? null,
        longitude: details.longitude ?? null,
        roomType: details.roomType ?? null,
        propertyType: details.propertyType ?? null,
        beds: details.beds ?? null,
        bedrooms: details.bedrooms ?? null,
        baths: details.baths ?? null,
        personCapacity: details.personCapacity ?? null,
        price: details.price ?? null,
        pricePerNight: details.pricePerNight ?? null,
        priceDisplay: details.priceDisplay ?? null,
        currency: details.currency ?? null,
        rating: details.rating ?? null,
        reviewCount: details.reviewCount ?? null,
        isGuestFavorite: details.isGuestFavorite ?? null,
        images: details.images ?? [],
        description: details.description ?? null,
        hostId: details.hostId ?? null,
        hostName: details.hostName ?? null,
        hostUrl: details.hostUrl ?? null,
        isSuperhost: details.isSuperhost ?? null,
        searchLocation: details.searchLocation ?? null,
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        scrapedAt: details.scrapedAt ?? new Date().toISOString(),
    };
}

/**
 * Collect one listing row per supplied link, in the order the links were given.
 * `cap` bounds how many links are looked up at all — the run's export slots —
 * so surplus links are never processed just to be trimmed away afterwards.
 */
export async function collectFromUrls(
    urls: string[],
    input: NormalizedInput,
    client: CollectionClient,
    ctx: RunContext,
    cap?: number,
): Promise<ListingRecord[]> {
    const sectionCap = input.caps.maxListingsFromUrls > 0 ? input.caps.maxListingsFromUrls : Number.POSITIVE_INFINITY;
    const urlCap = cap !== undefined ? Math.min(cap, sectionCap) : sectionCap;
    const seen = new Set<string>();
    const candidates: string[] = [];

    for (const url of urls) {
        if (urlCap > 0 && candidates.length >= urlCap) break;

        const match = url.match(/\/rooms\/(\d+)/);
        if (!match) {
            ctx.log.warning('Skipped a link that did not contain a listing id.');
            continue;
        }

        const listingId = match[1];
        if (seen.has(listingId)) continue;
        seen.add(listingId);
        candidates.push(listingId);
    }

    const results: Array<ListingRecord | null> = new Array(candidates.length).fill(null);

    await runPool(candidates, COLLECTION_CONCURRENCY, async (listingId, index) => {
        if (!ctx.canContinue()) return;
        try {
            const body = await client.getDocument(listingRequest(listingId));
            const details = normalizeListingDocument(body, listingId, listingContext('', input));
            if (!details) {
                ctx.log.warning(LogMessages.listingNotFound(listingId));
                return;
            }
            results[index] = asListingRecord(details, listingId, input);
        } catch (error) {
            if (error instanceof CollectionError) {
                ctx.log.warning(`${LogMessages.listingFailed(listingId)} ${safeErrorMessage(error)}`);
            } else {
                ctx.log.warning(LogMessages.listingFailed(listingId));
            }
        }
    });

    return results.filter((row): row is ListingRecord => row !== null);
}

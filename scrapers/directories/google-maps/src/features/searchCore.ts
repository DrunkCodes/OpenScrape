import { parseSearchResults } from '../parsers/place.js';
import type { NormalizedInput, PlaceRecord, RunContext } from '../types.js';
import { applyPlaceFilters } from '../utils/filters.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { MapsClient } from '../utils/mapsClient.js';
import { enrichPlaceEmails } from '../utils/placeLoader.js';
import { SEARCH_PAGE_SIZE } from '../utils/pb.js';
import type { SearchRunState } from '../utils/searchState.js';

/** Parallel email fetches per search page — safe at 512 MB default memory. */
export const PLACE_ENRICH_CONCURRENCY = 4;

export interface SearchRunOptions {
    query: string;
    locationLabel: string;
    latitude: number;
    longitude: number;
    zoom: number;
    target: number;
    featureType?: PlaceRecord['featureType'];
    taskIndex?: number;
    searchTaskLabel?: string;
}

async function enrichAndPushPlace(
    input: NormalizedInput,
    client: MapsClient,
    ctx: RunContext,
    place: PlaceRecord,
): Promise<PlaceRecord> {
    const record = place;

    if (input.fetchEmails) {
        try {
            await enrichPlaceEmails(client, record, input);
        } catch {
            ctx.log.warning(LogMessages.emailDiscoveryFailed(record.title ?? 'this place'));
        }
    }

    await ctx.pushData(record);
    return record;
}

export async function paginateSearch(
    input: NormalizedInput,
    client: MapsClient,
    ctx: RunContext,
    options: SearchRunOptions,
    state: SearchRunState,
): Promise<number> {
    const featureType = options.featureType ?? 'search';
    let pushedForQuery = 0;
    let page = 0;

    while (
        pushedForQuery < options.target &&
        page < input.maxPagesPerQuery &&
        (await state.canContinue(input.maxItems))
    ) {
        const offset = page * SEARCH_PAGE_SIZE;
        const body = await client.fetchSearchPage({
            query: options.query,
            searchLocation: options.locationLabel,
            latitude: options.latitude,
            longitude: options.longitude,
            zoom: options.zoom,
            offset,
            language: input.language,
            country: input.country,
        });

        const places = parseSearchResults(body, {
            searchQuery: options.query,
            searchLocation: options.locationLabel,
            searchTaskIndex: options.taskIndex ?? null,
            searchTaskLabel: options.searchTaskLabel ?? null,
            includeRaw: input.includeRaw,
            startPosition: offset,
            featureType,
        });

        if (!places.length) break;

        const batch: PlaceRecord[] = [];
        for (const place of places) {
            if (pushedForQuery + batch.length >= options.target) break;
            if (!(await state.canContinue(input.maxItems))) break;
            if (!applyPlaceFilters(place, input)) continue;
            if (!(await state.claimPlace(place, input.maxItems))) continue;
            batch.push(place);
        }

        if (batch.length) {
            await mapWithConcurrency(batch, PLACE_ENRICH_CONCURRENCY, (place) =>
                enrichAndPushPlace(input, client, ctx, place),
            );
            pushedForQuery += batch.length;
        }

        page += 1;
        ctx.log.info(LogMessages.searchPage(options.query, page, pushedForQuery));
        if (places.length < SEARCH_PAGE_SIZE) break;
    }

    return pushedForQuery;
}
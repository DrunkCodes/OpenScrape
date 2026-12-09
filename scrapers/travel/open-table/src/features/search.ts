/** Restaurant discovery across keywords and markets. */
import type { OpenTableClient } from '../clients/opentableClient.js';
import {
    buildSearchParams,
    extractInitialState,
    extractMultiSearch,
    parseRestaurants,
} from '../parsers/restaurant.js';
import type { NormalizedInput, NormalizedSearchTask, RestaurantRecord, RunLogger } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { enrichRestaurantContacts } from '../utils/contactEnrichment.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { ScanState } from '../utils/scanState.js';

/** Parallel contact enrichments per batch — external sites are independent hosts. */
const ENRICH_CONCURRENCY = 6;

function canonicalRestaurantUrl(raw: string | null): string | null {
    if (!raw) return null;
    if (raw.startsWith('//')) raw = `https:${raw}`;
    if (raw.startsWith('/')) return `https://www.opentable.com${raw}`;
    return raw.replace(/^https?:\/\/www\.opentable\.[a-z.]+/i, 'https://www.opentable.com');
}

function targetFor(input: NormalizedInput, task: NormalizedSearchTask, state: ScanState): number {
    let target = state.remaining(input.maxItems);
    if (input.maxPerTask > 0) target = Math.min(target, input.maxPerTask);
    if (task.maxItems > 0) target = Math.min(target, task.maxItems);
    return target;
}

export async function runSearch(
    input: NormalizedInput,
    client: OpenTableClient,
    log: RunLogger,
    state: ScanState,
): Promise<number> {
    let collected = 0;

    for (const task of input.searchTasks) {
        if (!state.canContinue(input.maxItems)) break;

        const target = targetFor(input, task, state);
        if (target <= 0) break;

        log.info(LogMessages.marketStart(task.label));
        const seen = new Set<number>();
        let pushedForTask = 0;
        let searchIndex = 0;

        for (let page = 1; page <= input.maxDepthPerTask; page += 1) {
            if (!state.canContinue(input.maxItems) || pushedForTask >= target) break;

            let searchData;
            try {
                const params = buildSearchParams({
                    term: task.keyword,
                    metroId: task.metroId,
                    latitude: task.latitude ?? undefined,
                    longitude: task.longitude ?? undefined,
                    dateTime: task.dateTime,
                    partySize: task.partySize,
                    priceBandIds: task.priceBandIds,
                    pageNumber: page,
                });

                const windowVars = await client.fetchWindowVars('/s', params);
                const initialState = extractInitialState(windowVars);
                if (!initialState) break;

                searchData = extractMultiSearch(initialState);

                // Some markets ignore an explicit market id — retry once without it.
                if (
                    (!searchData || searchData.restaurants.length === 0) &&
                    page === 1 &&
                    params.metroId != null
                ) {
                    const { metroId: _drop, ...rest } = params;
                    const retryVars = await client.fetchWindowVars('/s', rest);
                    const retryState = extractInitialState(retryVars);
                    searchData = retryState ? extractMultiSearch(retryState) : null;
                }
            } catch {
                log.warning(LogMessages.retry);
                break;
            }

            if (!searchData || searchData.restaurants.length === 0) {
                log.info(LogMessages.noMoreResults(task.label));
                break;
            }

            const restaurants = parseRestaurants(searchData.restaurants, 'search');

            for (const restaurant of restaurants) {
                if (!state.canContinue(input.maxItems) || pushedForTask >= target) break;
                restaurant.url = canonicalRestaurantUrl(restaurant.url);
                restaurant.sourceUrl = restaurant.url;
                restaurant.marketLabel = task.label;
                restaurant.searchKeyword = task.keyword;
                restaurant.searchIndex = ++searchIndex;
            }

            // Enrich contacts in parallel, then stream results in order.
            const bounded = restaurants.slice(0, Math.max(0, target - pushedForTask));
            const enriched: RestaurantRecord[] = input.enrichContacts
                ? await mapWithConcurrency(bounded, ENRICH_CONCURRENCY, async (record) => {
                      try {
                          await enrichRestaurantContacts(client, record);
                      } catch {
                          log.warning(LogMessages.contactsFailed);
                      }
                      return record;
                  })
                : bounded;

            for (const record of enriched) {
                if (!state.canContinue(input.maxItems) || pushedForTask >= target) break;
                if (record.restaurantId != null) {
                    if (seen.has(record.restaurantId)) continue;
                    seen.add(record.restaurantId);
                }
                await state.push(record);
                pushedForTask += 1;
                collected += 1;
            }

            log.info(LogMessages.marketProgress(task.label, pushedForTask));
            if (searchData.restaurants.length < searchData.limit) break;
        }

        log.info(LogMessages.marketComplete(task.label, pushedForTask));
    }

    return collected;
}

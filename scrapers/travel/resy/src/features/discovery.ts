/**
 * Venue discovery across markets.
 *
 * For every task the market is collected in layers so rows are as complete as
 * possible: the curated market collections first (richest rows), then a
 * geo-radius pass around the market centre when a larger target is requested.
 * Records stream to the dataset as they are collected so memory stays flat.
 */

import type { NearbyResult, ResyClient } from '../clients/resyClient.js';
import { MARKET_COLLECTIONS, PAGE_SIZE } from '../config/constants.js';
import { parseVenue, venueKey } from '../parsers/venue.js';
import type { NormalizedInput, NormalizedSearchTask, RecordEnricher, RunLogger, VenueRecord } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { keywordMatches } from '../utils/filters.js';
import type { ScanState } from '../utils/scanState.js';

function targetFor(input: NormalizedInput, task: NormalizedSearchTask, state: ScanState): number {
    let target = state.remaining(input.maxItems);
    if (input.maxPerTask > 0) target = Math.min(target, input.maxPerTask);
    if (task.maxItems > 0) target = Math.min(target, task.maxItems);
    return target;
}

function emit(
    raw: unknown,
    task: NormalizedSearchTask,
    ctx: { scrapedAt: string; searchIndex: number },
) {
    return parseVenue(raw, {
        featureType: 'venue_discovery',
        marketCode: task.marketCode,
        marketLabel: task.label,
        searchKeyword: task.keyword || null,
        searchIndex: ctx.searchIndex,
        scrapedAt: ctx.scrapedAt,
    });
}

export async function runDiscovery(
    input: NormalizedInput,
    client: ResyClient,
    log: RunLogger,
    state: ScanState,
    enricher: RecordEnricher | null = null,
): Promise<number> {
    let collected = 0;
    const scrapedAt = new Date().toISOString();

    for (const task of input.searchTasks) {
        if (!state.canContinue(input.maxItems)) break;

        const target = targetFor(input, task, state);
        if (target <= 0) break;

        log.info(LogMessages.marketStart(task.label));
        let pushedForTask = 0;
        let searchIndex = 0;
        // Set when the market itself cannot be reached — stop retrying every
        // collection and move on instead of burning the run's time budget.
        let taskUnavailable = false;

        /** Phase 1 — parse, filter and de-duplicate a page, within the budget. */
        const selectPage = (raws: unknown[]): VenueRecord[] => {
            const selected: VenueRecord[] = [];
            for (const raw of raws) {
                const budget = Math.min(state.remaining(input.maxItems), target - pushedForTask - selected.length);
                if (budget <= 0) break;
                const record = emit(raw, task, { scrapedAt, searchIndex: 0 });
                if (!keywordMatches(record, task.keyword)) continue;
                if (!state.claim(`venue_discovery:${venueKey(record)}`)) continue;
                selected.push(record);
            }
            return selected;
        };

        /**
         * Phase 2 — start contact resolution for the batch, then stream the
         * records out. The page loop has already requested the next page, so
         * lookups for this batch overlap that fetch instead of following it.
         */
        const flush = async (records: VenueRecord[]): Promise<number> => {
            if (!records.length) return 0;
            enricher?.enqueue(records);
            let pushed = 0;
            for (const record of records) {
                if (!state.canContinue(input.maxItems) || pushedForTask >= target) break;
                searchIndex += 1;
                record.searchIndex = searchIndex;
                await state.push(record);
                pushedForTask += 1;
                collected += 1;
                pushed += 1;
            }
            return pushed;
        };

        // Layer 1 — curated market collections (richest rows).
        if (task.marketCode) {
            const marketCode = task.marketCode;

            /** One collection page request — safe to start ahead of its use. */
            const fetchMarketPage = async (collection: string, page: number): Promise<unknown[] | null> => {
                try {
                    return await client.listMarket({
                        marketCode,
                        collection,
                        day: task.day,
                        partySize: task.partySize,
                        limit: PAGE_SIZE.market,
                        offset: page * PAGE_SIZE.market,
                    });
                } catch {
                    log.warning(LogMessages.retry);
                    taskUnavailable = true;
                    return null;
                }
            };

            for (const collection of MARKET_COLLECTIONS) {
                if (taskUnavailable) break;
                if (!state.canContinue(input.maxItems) || pushedForTask >= target) break;

                // Pages are requested one ahead, so the wait for the next page
                // overlaps the contact resolution and push of the current batch
                // instead of following it.
                let next: Promise<unknown[] | null> | null = fetchMarketPage(collection, 0);
                for (let page = 0; page < input.maxPagesPerTask; page += 1) {
                    if (taskUnavailable) break;
                    if (!state.canContinue(input.maxItems) || pushedForTask >= target) break;

                    const pageVenues: unknown[] | null = await next;
                    if (!pageVenues || pageVenues.length === 0) break;

                    const selected = selectPage(pageVenues);
                    const shortPage: boolean = pageVenues.length < PAGE_SIZE.market;
                    next = shortPage || page + 1 >= input.maxPagesPerTask ? null : fetchMarketPage(collection, page + 1);

                    const newInPage = await flush(selected);

                    log.info(LogMessages.marketProgress(task.label, pushedForTask));
                    if (newInPage === 0 || !next) break;
                }
            }
        }

        // Layer 2 — geo-radius pass around the market centre for deeper targets.
        const hasCenter = task.latitude != null && task.longitude != null;
        if (hasCenter && !taskUnavailable && pushedForTask < target && state.canContinue(input.maxItems)) {
            /** One radius page request — safe to start ahead of its use. */
            const fetchGeoPage = (fromBookmark: number | null) =>
                client
                    .findNearby({
                        lat: task.latitude as number,
                        lng: task.longitude as number,
                        day: task.day,
                        partySize: task.partySize,
                        limit: PAGE_SIZE.geo,
                        bookmark: fromBookmark,
                    })
                    .catch(() => {
                        log.warning(LogMessages.retry);
                        return null;
                    });

            let bookmark: number | null = null;
            let next: Promise<NearbyResult | null> | null = fetchGeoPage(bookmark);
            for (let page = 0; page < input.maxPagesPerTask; page += 1) {
                if (!state.canContinue(input.maxItems) || pushedForTask >= target) break;

                const result: NearbyResult | null = await next;
                if (!result || !result.venues.length) break;

                const selected = selectPage(result.venues);
                // A missing or unchanged bookmark means there is no next page.
                const exhausted: boolean = result.bookmark == null || result.bookmark === bookmark;
                next = exhausted ? null : fetchGeoPage(result.bookmark);
                if (!exhausted) bookmark = result.bookmark;

                const newInPage = await flush(selected);
                if (newInPage === 0 || !next) break;
            }
        }

        log.info(LogMessages.marketComplete(task.label, pushedForTask));
    }

    if (state.skippedDuplicates > 0) log.info(LogMessages.dedupeNote(state.skippedDuplicates));
    return collected;
}

/**
 * Full catalog scan.
 *
 * Pages through the complete venue catalog and applies local scoping filters
 * (country, region, city, keyword). Every page is
 * parsed and released immediately, so the run stays light regardless of how
 * deep it goes.
 */

import type { ResyClient } from '../clients/resyClient.js';
import { PAGE_SIZE } from '../config/constants.js';
import { parseVenue, venueKey } from '../parsers/venue.js';
import type { NormalizedInput, RecordEnricher, RunLogger, VenueRecord } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { catalogMatches } from '../utils/filters.js';
import type { ScanState } from '../utils/scanState.js';

/** Hard ceiling on pages so a very broad scan still terminates. */
const MAX_CATALOG_PAGES = 200;

export async function runCatalogScan(
    input: NormalizedInput,
    client: ResyClient,
    log: RunLogger,
    state: ScanState,
    enricher: RecordEnricher | null = null,
): Promise<number> {
    let collected = 0;
    let searchIndex = 0;
    const scrapedAt = new Date().toISOString();
    const day = input.searchTasks[0]?.day ?? new Date().toISOString().slice(0, 10);

    log.info(LogMessages.catalogStart);

    /** One catalog page request — safe to start ahead of its use. */
    const fetchCatalogPage = (page: number) =>
        client
            .listCatalog({
                day,
                partySize: 2,
                limit: PAGE_SIZE.catalog,
                offset: page * PAGE_SIZE.catalog,
            })
            .catch(() => {
                log.warning(LogMessages.retry);
                return null;
            });

    // The next page is requested one ahead, so the wait for it overlaps the
    // contact resolution and push of the current batch instead of following it.
    let next: Promise<unknown[] | null> | null = fetchCatalogPage(0);
    for (let page = 0; page < MAX_CATALOG_PAGES; page += 1) {
        if (!state.canContinue(input.maxItems)) break;

        const venues: unknown[] | null = await next;
        if (!venues || venues.length === 0) break;

        const shortPage: boolean = venues.length < PAGE_SIZE.catalog;
        next = shortPage || page + 1 >= MAX_CATALOG_PAGES ? null : fetchCatalogPage(page + 1);

        // Parse, scope and de-duplicate the page first (cheap, synchronous).
        const selected: VenueRecord[] = [];
        for (const raw of venues) {
            if (!state.canContinue(input.maxItems)) break;
            const record = parseVenue(raw, {
                featureType: 'market_catalog',
                searchKeyword: input.catalogKeyword || null,
                scrapedAt,
            });
            if (!catalogMatches(record, input)) continue;
            if (!state.claim(`market_catalog:${venueKey(record)}`)) continue;
            selected.push(record);
        }

        // Start contact resolution for the batch, then stream it out — the
        // next page is already on its way, so the two overlap.
        if (selected.length) {
            enricher?.enqueue(selected);
            for (const record of selected) {
                if (!state.canContinue(input.maxItems)) break;
                searchIndex += 1;
                record.searchIndex = searchIndex;
                await state.push(record);
                collected += 1;
            }
        }

        log.info(LogMessages.catalogProgress(collected));
        if (!next) break;
    }

    log.info(LogMessages.catalogComplete(collected));
    return collected;
}

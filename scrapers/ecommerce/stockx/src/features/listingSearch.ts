import type { ActorInput, ListingSearchRecord, RunContext } from '../types.js';
import type { StockXClient } from '../utils/stockxClient.js';
import { mapSearchTile, mapProductDetail, mergeDetailIntoTile } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, ENRICH_GROUP_SIZE, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const SORT_MAP: Record<string, string> = {
    newest: 'newest',
    'most-active': 'most-active',
    lowest_ask: 'lowest_ask',
    highest_bid: 'highest_bid',
    deadstock_sold: 'deadstock_sold',
};

export async function runListingSearch(
    input: ActorInput,
    client: StockXClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const keywords = (input.searchKeywords?.length
        ? input.searchKeywords
        : input.searchKeyword?.trim()
          ? [input.searchKeyword.trim()]
          : [])
        .map((k) => k.trim())
        .filter(Boolean);

    if (!keywords.length) {
        ctx.log.warning(LogMessages.searchSkipNoKeywords);
        return;
    }

    const amount = Math.min(Math.max(input.searchMaxResults ?? 10, 1), 200);
    const sortBy = input.searchSort ? (SORT_MAP[input.searchSort] ?? undefined) : undefined;
    const fetchDetails = input.searchFetchFullDetails === true;

    ctx.log.info(`Listing Search: ${keywords.length} keyword(s), up to ${amount} result(s) each`);

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword, kwIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (kwIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(keyword, amount));

        let result;
        try {
            result = await client.searchProducts(keyword, {
                sortBy,
                brand: input.searchBrand || undefined,
                minPrice: input.searchMinPrice ?? undefined,
                maxPrice: input.searchMaxPrice ?? undefined,
                limit: amount,
            });
        } catch {
            ctx.log.warning(LogMessages.searchFailed(keyword));
            return;
        }

        const tiles = result.listings.slice(0, amount);
        if (!tiles.length) {
            ctx.log.info(LogMessages.searchNoMore(1));
            return;
        }
        ctx.log.info(LogMessages.searchPage(1, tiles.length));

        if (!fetchDetails) {
            // Fast path — stream one card per discovered listing, no buffering.
            let position = 0;
            for (const tile of tiles) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const card: ListingSearchRecord = mapSearchTile(tile, position);
                const ok = await ctx.pushData(card, `search:${card.item_id ?? position}`);
                if (!ok) return;
            }
            ctx.log.info(LogMessages.searchKwDone(keyword, position));
            return;
        }

        // Enrichment path — the same row is hydrated in place, never duplicated.
        // Items are enriched a small group at a time so a row still streams out
        // as soon as its own details land, without waiting on the whole keyword.
        ctx.log.info(LogMessages.enrichStart(tiles.length));
        let enriched = 0;
        let written = 0;
        for (let start = 0; start < tiles.length; start += ENRICH_GROUP_SIZE) {
            if (!(await state.canContinue(maxItems))) return;
            const group = tiles.slice(start, start + ENRICH_GROUP_SIZE);

            let details: Map<string, Awaited<ReturnType<StockXClient['getProductDetails']>>>;
            try {
                details = await client.getProductDetailsBatch(group.map((tile) => tile.url));
            } catch {
                details = new Map();
            }

            for (let offset = 0; offset < group.length; offset++) {
                if (!(await state.canContinue(maxItems))) return;
                const tile = group[offset];
                const base = mapSearchTile(tile, start + offset + 1);
                let record: ListingSearchRecord = base;
                const detail = details.get(tile.url);
                if (detail) {
                    record = mergeDetailIntoTile(base, mapProductDetail(detail, tile.url));
                } else {
                    ctx.log.warning(LogMessages.enrichFailed(tile.slug ?? 'unknown'));
                }
                const ok = await ctx.pushData(record, `search:${record.item_id ?? record.position}`);
                if (!ok) return;
                written += 1;
                if (record.detailsFetched) enriched += 1;
            }
        }
        ctx.log.info(LogMessages.enrichDone(enriched));
        ctx.log.info(LogMessages.searchKwDone(keyword, written));
    });
    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}

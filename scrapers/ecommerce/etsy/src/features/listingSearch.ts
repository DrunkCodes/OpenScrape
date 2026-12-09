import type { ActorInput, EtsyCollector, FeatureType, ListingRecord, RunContext, CatalogPage } from '../types.js';
import { DETAIL_CONCURRENCY, KEYWORD_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import { LogMessages } from '../utils/actorLog.js';
export async function streamCatalog(input: ActorInput, client: EtsyCollector, ctx: RunContext, options: {
    cap: number; featureType: FeatureType; keyword?: string; fetchPage: (page: number) => Promise<CatalogPage>;
}): Promise<void> {
    let discovered = 0;
    const seen = new Set<string>();
    let prefetched: Promise<CatalogPage | Error> | undefined;
    for (let page = 1; discovered < options.cap && await ctx.canContinue(); page += 1) {
        const result = prefetched ? await prefetched : await options.fetchPage(page);
        if (result instanceof Error) throw result;
        prefetched = undefined;
        const batch: ListingRecord[] = [];
        for (const row of result.listings) {
            if (discovered >= options.cap || batch.length >= await ctx.remaining()) break;
            if (seen.has(row.item_id)) continue;
            seen.add(row.item_id); discovered += 1;
            batch.push({ ...row, featureType: options.featureType, position: discovered, search_keyword: options.keyword ?? null });
        }
        if (!batch.length) break;
        // One-page lookahead keeps discovery independent from detail latency.
        if (input.searchFetchFullDetails && result.hasMore && discovered < options.cap && batch.length < await ctx.remaining()) {
            prefetched = (async () => { await jitterPause(); return options.fetchPage(page + 1); })()
                .catch(() => new Error('Temporary network issue while fetching details'));
        }
        // Only this chunk and one lookahead page are retained.
        await mapWithConcurrency(batch, input.searchFetchFullDetails ? DETAIL_CONCURRENCY : 1, async (base) => {
            if (!await ctx.canContinue()) return;
            let row = base;
            if (input.searchFetchFullDetails && options.featureType !== 'sold_history' && base.status !== 'sold') {
                try {
                    const detail = await client.listingDetails(base.item_url, input);
                    row = { ...base };
                    for (const [key, value] of Object.entries(detail)) {
                        if (value !== null && value !== undefined && (!Array.isArray(value) || value.length)) Object.assign(row, { [key]: value });
                    }
                    row.featureType = base.featureType; row.position = base.position; row.search_keyword = base.search_keyword;
                } catch { ctx.log.warning(LogMessages.detailsUnavailable); }
            }
            await ctx.pushData(row, `${options.featureType}:${row.item_id}`);
        });
        if (!result.hasMore || !await ctx.canContinue()) { await prefetched; break; }
        if (!prefetched) await jitterPause();
    }
}
export async function runListingSearch(input: ActorInput, client: EtsyCollector, ctx: RunContext): Promise<void> {
    await mapWithConcurrency(input.searchKeywords ?? [], KEYWORD_CONCURRENCY, async (keyword) => {
        if (!await ctx.canContinue()) return;
        ctx.log.info(`Listing Search — up to ${input.searchMaxResults} results per keyword.`);
        await streamCatalog(input, client, ctx, { cap: input.searchMaxResults ?? 10, featureType: 'listing_search', keyword,
            fetchPage: (page) => client.searchListings(keyword, input, page) });
    });
}

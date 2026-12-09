import type { ActorInput, ListingSearchRecord, RunContext } from '../types.js';
import type { VintedClient } from '../utils/vintedClient.js';
import { mapSearchCard, mapListingDetail, mergeDetailIntoSearch } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { resolveMarket } from '../utils/vintedClient.js';

const SORT_MAP: Record<string, string> = {
    relevance: 'relevance',
    newest: 'newest_first',
    price_low_to_high: 'price_low_to_high',
    price_high_to_low: 'price_high_to_low',
};

const CONDITION_MAP: Record<string, string> = {
    new_with_tags: '6',
    new_without_tags: '1',
    very_good: '2',
    good: '3',
    satisfactory: '4',
};

export async function runListingSearch(
    input: ActorInput,
    client: VintedClient,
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
    const order = input.searchSort ? SORT_MAP[input.searchSort] : undefined;
    const conditionId = input.searchCondition ? CONDITION_MAP[input.searchCondition] : undefined;
    const fetchDetails = input.searchFetchFullDetails === true;
    const market = resolveMarket(input.country);

    let brandId: string | undefined;
    if (input.searchBrand?.trim()) {
        brandId = (await client.resolveBrandId(input.searchBrand.trim())) ?? undefined;
    }

    ctx.log.info(`Listing Search: ${keywords.length} keyword(s), up to ${amount} result(s) each`);

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword, kwIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (kwIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(keyword, amount));

        const seen = new Set<string>();
        const collected: ListingSearchRecord[] = [];
        let page = 1;

        while (collected.length < amount && (await state.canContinue(maxItems))) {
            const result = await client.searchCatalog(keyword, {
                page,
                order,
                brandId,
                conditionId,
                minPrice: input.searchMinPrice ?? undefined,
                maxPrice: input.searchMaxPrice ?? undefined,
            });

            if (!result.cards.length) {
                ctx.log.info(LogMessages.searchNoMore(page));
                break;
            }
            ctx.log.info(LogMessages.searchPage(page, result.cards.length));

            let newOnPage = 0;
            for (const card of result.cards) {
                if (collected.length >= amount) break;
                const key = card.id ?? card.url ?? `${page}:${card.position}`;
                if (seen.has(key)) continue;
                seen.add(key);
                newOnPage += 1;
                collected.push(mapSearchCard({ ...card, position: collected.length + 1 }, market.currency));
            }

            if (newOnPage === 0) break;
            page += 1;
            await jitterPause();
        }

        if (!fetchDetails) {
            for (const record of collected) {
                if (!(await state.canContinue(maxItems))) return;
                const ok = await ctx.pushData(record, `search:${record.item_id ?? record.position}`);
                if (!ok) return;
            }
            return;
        }

        if (!collected.length || !(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.enrichStart(collected.length));
        let enriched = 0;
        await mapWithConcurrency(collected, DETAIL_CONCURRENCY, async (base) => {
            if (!(await state.canContinue(maxItems))) return;
            if (!base.item_id) { await ctx.pushData(base, `search:${base.position}`); return; }
            try {
                // Prefer the card's direct listing path — it resolves in one hop.
                const detail = await client.getItemDetail(base.item_url || base.item_id);
                if (detail) {
                    const mapped = mapListingDetail(detail.fields, detail.url, market);
                    const merged = mergeDetailIntoSearch(base, mapped);
                    const ok = await ctx.pushData(merged, `search:${base.item_id}`);
                    if (ok) enriched += 1;
                } else {
                    // Enrichment unavailable for this item — still save the card
                    await ctx.pushData(base, `search:${base.item_id}`);
                }
            } catch {
                ctx.log.warning(LogMessages.enrichFailed(base.item_id ?? 'unknown'));
                await ctx.pushData(base, `search:${base.item_id}`);
            }
        });
        ctx.log.info(LogMessages.enrichDone(enriched));
    });

    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}

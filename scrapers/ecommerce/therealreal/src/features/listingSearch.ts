import type { ActorInput, ListingSearchRecord, RunContext } from '../types.js';
import type { TheRealRealClient } from '../utils/theRealRealClient.js';
import { mapSearchCard, enrichSearchCard } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { safeErrorMessage } from '../utils/safeLog.js';

/** UI sort values → catalog sort values. */
const SORT_MAP: Record<string, string> = {
    relevance: 'relevance',
    newest: 'default',
    price_low_to_high: 'price:asc',
    price_high_to_low: 'price:desc',
};

const PAGE_SIZE = 100;
const MAX_PAGES = 20;

export async function runListingSearch(
    input: ActorInput,
    client: TheRealRealClient,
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
    const sort = input.searchSort ? SORT_MAP[input.searchSort] : undefined;
    const fetchDetails = input.searchFetchFullDetails === true;
    const resolveDesigner = (id: string | null | undefined) => client.designerName(id);

    // Optional narrowing — resolved once; unknown values are dropped, never faked.
    let designerId: string | undefined;
    if (input.searchBrand?.trim()) {
        const designer = client.resolveDesigner(input.searchBrand);
        if (designer) {
            designerId = designer.id;
        } else {
            ctx.log.warning(`Designer not found: ${input.searchBrand.trim()} — continuing without the designer filter`);
        }
    }
    let taxonId: string | undefined;
    if (input.searchCategory?.trim()) {
        const taxon = client.resolveTaxon(input.searchCategory);
        if (taxon) {
            taxonId = taxon.id;
        } else {
            ctx.log.warning(`Category not found: ${input.searchCategory.trim()} — continuing without the category filter`);
        }
    }

    ctx.log.info(`Listing Search: ${keywords.length} keyword(s), up to ${amount} result(s) each`);

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword, kwIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (kwIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(keyword, amount));

        let offset = 0;
        let page = 0;
        let collected = 0;
        let totalAvailable = 0;
        const pending: ListingSearchRecord[] = [];

        try {
            while (collected < amount && page < MAX_PAGES && (await state.canContinue(maxItems))) {
                page += 1;
                const result = await client.searchProducts({
                    keywords: keyword,
                    designerId,
                    taxonId,
                    availability: 'available',
                    sort,
                    limit: Math.min(PAGE_SIZE, amount - collected),
                    offset,
                });
                totalAvailable = result.total;

                if (!result.products.length) {
                    if (page === 1) ctx.log.info(LogMessages.searchNoResults(keyword));
                    else ctx.log.info(LogMessages.searchNoMore(page));
                    break;
                }
                ctx.log.info(LogMessages.searchPage(page, result.products.length, result.total));

                for (const item of result.products) {
                    if (collected >= amount) break;
                    if (!(await state.canContinue(maxItems))) break;
                    collected += 1;
                    const record = mapSearchCard(item, collected, resolveDesigner);

                    if (!fetchDetails) {
                        // Stream immediately: one row per discovered item, no buffering.
                        const ok = await ctx.pushData(record, `search:${keyword}:${record.item_id ?? collected}`);
                        if (!ok) return;
                    } else {
                        pending.push(record);
                    }
                }

                if (!result.moreAvailable) break;
                offset = result.nextOffset;
                await jitterPause(200, 450);
            }
        } catch (error) {
            ctx.log.warning(`${LogMessages.searchFailed(keyword)} (${safeErrorMessage(error)})`);
        }

        if (collected > 0 && collected < amount && totalAvailable > collected) {
            ctx.log.info(LogMessages.searchLimited(keyword, totalAvailable, amount));
        }


        if (fetchDetails && pending.length && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(pending.length));
            let enriched = 0;
            await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                if (!base.item_id) {
                    await ctx.pushData(base, `search:${keyword}:${base.position}`);
                    return;
                }
                try {
                    const detail = await client.getProduct(base.item_id);
                    if (detail) {
                        // Enrich the SAME search row — no duplicates, nothing filtered out.
                        const merged = enrichSearchCard(base, detail, resolveDesigner);
                        const ok = await ctx.pushData(merged, `search:${keyword}:${base.item_id}`);
                        if (ok) enriched += 1;
                    } else {
                        await ctx.pushData(base, `search:${keyword}:${base.item_id}`);
                    }
                } catch {
                    ctx.log.warning(LogMessages.enrichFailed(base.item_id));
                    await ctx.pushData(base, `search:${keyword}:${base.item_id}`);
                }
            });
            ctx.log.info(LogMessages.enrichDone(enriched));
        }
    });

    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}


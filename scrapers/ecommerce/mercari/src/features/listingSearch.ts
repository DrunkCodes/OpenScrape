import type { ActorInput, ItemRecord, RunContext } from '../types.js';
import type { MercariClient, SearchItem } from '../utils/mercariClient.js';
import { mapItemRecord, enrichItemWithDetails } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { ENRICH_CONCURRENCY, KEYWORD_CONCURRENCY, mapWithConcurrency, jitterDelay } from '../utils/concurrency.js';
import type { MercariRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

const SORT_MAP: Record<string, string | undefined> = {
    relevance: undefined,
    created_time: 'SORT_CREATED_TIME',
    price_asc: 'SORT_PRICE',
    price_desc: 'SORT_PRICE',
    likes_desc: 'SORT_LIKE',
};

const ORDER_MAP: Record<string, string | undefined> = {
    price_asc: 'ORDER_ASC',
    price_desc: 'ORDER_DESC',
    created_time: 'ORDER_DESC',
    likes_desc: 'ORDER_DESC',
};

function wantsFullDetails(input: ActorInput): boolean {
    return input.searchFetchFullDetails === true;
}

function withinPriceRange(item: SearchItem, min?: number, max?: number): boolean {
    if (min != null && (item.price ?? 0) < min) return false;
    if (max != null && (item.price ?? 0) > max) return false;
    return true;
}

export async function runListingSearch(
    input: ActorInput,
    client: MercariClient,
    ctx: RunContext,
    state: MercariRunState,
    maxItems: number,
): Promise<void> {
    const keywords = (input.searchKeywords?.length
        ? input.searchKeywords
        : input.searchKeyword?.trim()
          ? [input.searchKeyword.trim()]
          : []
    )
        .map((k) => k.trim())
        .filter(Boolean);

    if (!keywords.length) {
        ctx.log.warning(LogMessages.searchSkipNoKeywords);
        return;
    }

    const country = (input.country as 'US' | 'JP') ?? 'US';
    client.setCountry(country);
    const amount = Math.min(Math.max(input.searchMaxResults ?? 10, 1), 200);
    const sort = SORT_MAP[input.searchSort ?? 'created_time'];
    const order = ORDER_MAP[input.searchSort ?? 'created_time'];
    const fetchDetails = wantsFullDetails(input);

    ctx.log.info(
        `Listing Search: ${keywords.length} keyword(s), up to ${KEYWORD_CONCURRENCY} in parallel`
        + (fetchDetails ? ', full details ON (merged into each row)' : ''),
    );

    let keywordIndex = 0;
    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword) => {
        if (!(await state.canContinue(maxItems))) return;

        // Small randomized pause between keyword chunks keeps runs smooth.
        if (keywordIndex > 0) await jitterDelay();
        keywordIndex += 1;

        ctx.log.info(LogMessages.searchStart(keyword, country, amount));

        let pageToken = '';
        let page = 0;
        let collected = 0;
        const pending: ItemRecord[] = [];

        while (collected < amount && page < 25 && (await state.canContinue(maxItems))) {
            page += 1;
            const pageSize = Math.min(30, amount - collected + 8);

            try {
                const result = await client.searchItems({
                    keyword,
                    pageSize,
                    pageToken,
                    sort,
                    order,
                    priceMin: input.searchMinPrice,
                    priceMax: input.searchMaxPrice,
                    itemConditionId: input.searchItemCondition,
                    status: input.searchStatus?.length ? input.searchStatus : ['STATUS_ON_SALE'],
                    categoryId: input.searchCategoryId ? [input.searchCategoryId] : undefined,
                    shippingPayerId: input.searchShippingPayer,
                });

                if (!result.items.length) {
                    ctx.log.info(LogMessages.searchNoMore(page));
                    break;
                }

                ctx.log.info(LogMessages.searchPage(page, result.items.length));

                for (const item of result.items) {
                    if (collected >= amount) break;
                    if (!(await state.canContinue(maxItems))) break;

                    if (!withinPriceRange(item, input.searchMinPrice, input.searchMaxPrice)) continue;

                    collected += 1;
                    const record = mapItemRecord(item, country, 'listing_search', collected);

                    if (!fetchDetails) {
                        // Stream each row immediately — RAM stays flat on long runs.
                        const ok = await ctx.pushData(record, `search:${item.id}`);
                        if (!ok) return;
                    } else {
                        pending.push(record);
                    }
                }

                if (!result.hasNext || !result.nextPageToken) break;
                pageToken = result.nextPageToken;
            } catch (error) {
                ctx.log.warning(`Search page ${page} paused: ${safeErrorMessage(error)}`);
                break;
            }
        }

        // Hydrate each pending search hit with full details — same row, no duplicates.
        if (fetchDetails && pending.length && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(pending.length));

            let detailsSaved = 0;
            await mapWithConcurrency(pending, ENRICH_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                const id = base.item_id;
                if (!id) {
                    await ctx.pushData(base, `search:pos:${base.position}`);
                    return;
                }
                try {
                    const detail = await client.getItem(id);
                    if (detail) {
                        const merged = enrichItemWithDetails(base, detail);
                        const ok = await ctx.pushData(merged, `search:${id}`);
                        if (ok) detailsSaved += 1;
                    } else {
                        // Never drop partial items — push the fast search card as-is.
                        await ctx.pushData(base, `search:${id}`);
                    }
                } catch (e) {
                    ctx.log.warning(`${LogMessages.enrichFailed(id)} (${safeErrorMessage(e)})`);
                    await ctx.pushData(base, `search:${id}`);
                }
            });
            ctx.log.info(LogMessages.enrichDone(detailsSaved));
        }
    });

    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}

import type { ActorInput, ListingSearchRecord, RunContext } from '../types.js';
import type { LeboncoinClient } from '../utils/leboncoinClient.js';
import { mapSearchItem, enrichSearchRecord } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const SORT_MAP: Record<string, string> = {
    relevance: 'relevance',
    date: 'date',
    price_asc: 'price_asc',
    price_desc: 'price_desc',
};

export async function runListingSearch(
    input: ActorInput,
    client: LeboncoinClient,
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

    const amount = Math.min(Math.max(input.searchMaxResults ?? 10, 1), 350);
    const sortBy = input.searchSort ? (SORT_MAP[input.searchSort] ?? undefined) : undefined;
    const fetchDetails = input.searchFetchFullDetails === true;

    ctx.log.info(`Listing Search: ${keywords.length} keyword(s), up to ${amount} result(s) each`);

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword, kwIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (kwIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(keyword, amount));

        let page = 1;
        let collected = 0;
        const pending: ListingSearchRecord[] = [];

        while (collected < amount && (await state.canContinue(maxItems))) {
            const result = await client.searchAds({
                text: keyword,
                categoryId: input.searchCategoryId || undefined,
                page,
                sort: sortBy,
                minPrice: input.searchMinPrice ?? undefined,
                maxPrice: input.searchMaxPrice ?? undefined,
                departmentCode: input.searchDepartmentCode || undefined,
                ownerType: input.searchOwnerType || undefined,
            });

            if (!result.ads.length) {
                ctx.log.warning(LogMessages.searchNoData(keyword));
                break;
            }
            ctx.log.info(LogMessages.searchPage(page, result.ads.length));
            const searchUrl = buildSearchUrl(keyword, input);

            for (const ad of result.ads) {
                if (collected >= amount) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapSearchItem(ad, collected, result.totals, searchUrl);

                if (!fetchDetails) {
                    // Stream immediately: one row per discovered ad, no buffering
                    const ok = await ctx.pushData(record, `search:${record.ad_id ?? collected}`);
                    if (!ok) return;
                } else {
                    pending.push(record);
                }
            }
            if (!result.moreAvailable || !result.nextPage) break;
            page = result.nextPage;
            await jitterPause();
        }

        if (fetchDetails && pending.length && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(pending.length));
            let enriched = 0;
            await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                if (!base.ad_id && !base.ad_url) {
                    await ctx.pushData(base, `search:${base.position}`);
                    return;
                }
                try {
                    const detail = await client.getAdDetail(base.ad_url ?? base.ad_id!);
                    if (detail) {
                        // Enrich the SAME search row — no duplicates, nothing filtered out
                        const merged = enrichSearchRecord(base, detail);
                        const ok = await ctx.pushData(merged, `search:${base.ad_id}`);
                        if (ok) enriched += 1;
                    } else {
                        // Enrichment unavailable for this ad — still save the card
                        await ctx.pushData(base, `search:${base.ad_id}`);
                    }
                } catch {
                    ctx.log.warning(LogMessages.enrichFailed(base.ad_id ?? 'unknown'));
                    await ctx.pushData(base, `search:${base.ad_id}`);
                }
            });
            ctx.log.info(LogMessages.enrichDone(enriched));
        }
    });
    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}

function buildSearchUrl(keyword: string, input: ActorInput): string {
    const params = new URLSearchParams();
    if (keyword) params.set('text', keyword);
    if (input.searchCategoryId) params.set('category', input.searchCategoryId);
    if (input.searchSort && input.searchSort !== 'relevance') params.set('sort', input.searchSort);
    if (input.searchMinPrice != null || input.searchMaxPrice != null) {
        params.set('price', `${input.searchMinPrice ?? ''}-${input.searchMaxPrice ?? ''}`);
    }
    if (input.searchDepartmentCode) params.set('gd', input.searchDepartmentCode);
    if (input.searchOwnerType) params.set('f', input.searchOwnerType === 'pro' ? 'c' : 'p');
    const qs = params.toString();
    return qs ? `https://www.leboncoin.fr/recherche?${qs}` : 'https://www.leboncoin.fr/recherche';
}

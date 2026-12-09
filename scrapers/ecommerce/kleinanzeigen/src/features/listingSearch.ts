import type { ActorInput, ListingSearchRecord, RunContext } from '../types.js';
import type { KleinanzeigenClient, CatalogCard } from '../utils/kleinanzeigenClient.js';
import { mapSearchCard, mergeDetailIntoSearch } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const CONDITION_TOKENS: Record<string, string> = {
    new_with_tags: 'global.zustand_s:new_with_tag',
    new: 'global.zustand_s:new',
    like_new: 'global.zustand_s:like_new',
    ok: 'global.zustand_s:ok',
    alright: 'global.zustand_s:alright',
};

function buildCatalogUrl(input: ActorInput, keyword: string, pageNum: number): string {
    const params = new URLSearchParams();

    params.set('keywords', encodeURIComponent(keyword).replace(/%20/g, '+'));
    if (input.searchMinPrice != null) params.set('minPrice', String(input.searchMinPrice));
    if (input.searchMaxPrice != null) params.set('maxPrice', String(input.searchMaxPrice));
    if (input.searchSort === 'newest') params.set('sortBy', 'creationTime');
    if (input.searchSort === 'price_low_to_high') params.set('sortBy', 'priceAsc');
    if (input.searchSort === 'price_high_to_low') params.set('sortBy', 'priceDesc');
    if (pageNum > 1) params.set('pageNum', String(pageNum));

    // Lead tags (buy-now / wanted) ride on every row — the catalog is never
    // filtered server-side, so result volume stays predictable for pricing.
    let attrSegment = '';
    if (input.searchCondition) attrSegment = `+${CONDITION_TOKENS[input.searchCondition] ?? ''}`;

    // Category slugs paginate with /s-seite:N/ path segments, not query params.
    return input.searchCategory
        ? `https://www.kleinanzeigen.de/s-${input.searchCategory}/${encodeURIComponent(keyword).replace(/%20/g, '+')}/k0${attrSegment}${pageNum > 1 ? `/s-seite:${pageNum}` : ''}`
        : `https://www.kleinanzeigen.de/s-suchanfrage.html?${params.toString()}`;
}

export async function runListingSearch(
    input: ActorInput,
    client: KleinanzeigenClient,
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
    const fetchDetails = input.searchFetchFullDetails === true;

    ctx.log.info(`Listing Search: ${keywords.length} keyword(s), up to ${amount} result(s) each`);

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword, kwIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (kwIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(keyword, amount));

        let pageNum = 1;
        let collected = 0;
        const pending: ListingSearchRecord[] = [];

        while (collected < amount && (await state.canContinue(maxItems))) {
            const url = buildCatalogUrl(input, keyword, pageNum);
            const result = await client.fetchCatalog(url);

            if (!result.cards.length) { ctx.log.info(LogMessages.searchNoMore(collected + 1)); break; }
            ctx.log.info(LogMessages.searchPage(collected + 1, result.cards.length));

            for (const card of result.cards as CatalogCard[]) {
                if (collected >= amount) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapSearchCard(card, collected);

                if (!fetchDetails) {
                    // Stream immediately: one row per discovered item, no buffering
                    const ok = await ctx.pushData(record, `search:${record.item_id ?? collected}`);
                    if (!ok) return;
                } else {
                    pending.push(record);
                }
            }

            if (!result.moreAvailable || !result.nextPage || result.nextPage <= pageNum) break;
            pageNum = result.nextPage;
            await jitterPause();
        }

        if (fetchDetails && pending.length && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(pending.length));
            let enriched = 0;
            await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                if (!base.item_url) { await ctx.pushData(base, `search:${base.position}`); return; }
                // One bounded retry per listing: residential egress occasionally
                // drops a request; a single retry recovers most of them without
                // meaningfully affecting run time.
                let detail = null;
                for (let attempt = 0; attempt < 2 && !detail; attempt++) {
                    if (attempt > 0) await jitterPause(400, 900);
                    try {
                        detail = await client.fetchListingDetail(base.item_url);
                    } catch {
                        detail = null;
                    }
                }
                try {
                    if (detail) {
                        // Enrich the SAME search row — no duplicates, nothing filtered out
                        const merged = mergeDetailIntoSearch(base, detail);
                        const ok = await ctx.pushData(merged, `search:${base.item_id}`);
                        if (ok) enriched += 1;
                    } else {
                        // Enrichment unavailable for this item — still save the card
                        ctx.log.warning(LogMessages.enrichFailed(base.item_id ?? 'unknown'));
                        await ctx.pushData(base, `search:${base.item_id}`);
                    }
                } catch {
                    ctx.log.warning(LogMessages.enrichFailed(base.item_id ?? 'unknown'));
                }
            });
            ctx.log.info(LogMessages.enrichDone(enriched));
        }
    });
    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}

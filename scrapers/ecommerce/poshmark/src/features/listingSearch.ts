import type { ActorInput, ListingSearchRecord, ListingDetailsRecord, RunContext } from '../types.js';
import type { PoshmarkClient } from '../utils/poshmarkClient.js';
import { mapSearchItem, mapListingDetailFromState } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const SORT_MAP: Record<string, string> = {
    relevance: 'relevance',
    newest: 'newest',
    price_low_to_high: 'price_low_to_high',
    price_high_to_low: 'price_high_to_low',
};

export async function runListingSearch(
    input: ActorInput,
    client: PoshmarkClient,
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

        let maxId: string | undefined;
        let collected = 0;
        const pending: ListingSearchRecord[] = [];

        while (collected < amount && (await state.canContinue(maxItems))) {
            // Structured catalog path with automatic fallback
            const result = await client.searchListings(keyword, {
                maxId,
                sortBy,
                brand: input.searchBrand || undefined,
                size: input.searchSize || undefined,
                minPrice: input.searchMinPrice ?? undefined,
                maxPrice: input.searchMaxPrice ?? undefined,
                condition: input.searchCondition || undefined,
            });

            if (!result.listings.length) { ctx.log.info(LogMessages.searchNoMore(collected + 1)); break; }
            ctx.log.info(LogMessages.searchPage(collected + 1, result.listings.length));

            for (const item of result.listings) {
                if (collected >= amount) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapSearchItem(item, collected);

                if (!fetchDetails) {
                    // Stream immediately: one row per discovered item, no buffering
                    const ok = await ctx.pushData(record, `search:${record.item_id ?? collected}`);
                    if (!ok) return;
                } else {
                    pending.push(record);
                }
            }
            if (!result.moreAvailable || !result.nextMaxId) break;
            maxId = result.nextMaxId;
            await jitterPause();
        }

        if (fetchDetails && pending.length && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(pending.length));
            let enriched = 0;
            await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                if (!base.item_id) { await ctx.pushData(base, `search:${base.position}`); return; }
                try {
                    const url = base.item_url || `https://poshmark.com/listing/-${base.item_id}`;
                    const stateData = await client.getListingStateData(url);
                    if (stateData) {
                        const detail: ListingDetailsRecord = mapListingDetailFromState(
                            stateData.listingDetails,
                            stateData.listerData,
                            stateData.presentationDetails,
                            url,
                        );
                        // Enrich the SAME search row — no duplicates, nothing filtered out
                        const merged: ListingSearchRecord = {
                            ...base,
                            title: detail.title ?? base.title,
                            description: detail.description ?? base.description,
                            main_image_url: detail.main_image_url ?? base.main_image_url,
                            additional_image_urls: detail.additional_image_urls.length ? detail.additional_image_urls : base.additional_image_urls,
                            status: detail.status ?? base.status,
                            current_price: detail.current_price ?? base.current_price,
                            original_price: detail.original_price ?? base.original_price,
                            discount_percentage: detail.discount_percentage ?? base.discount_percentage,
                            price_drop_amount: detail.price_drop_amount ?? base.price_drop_amount,
                            shipping_cost: detail.shipping_cost,
                            free_shipping: detail.free_shipping,
                            brand: detail.brand ?? base.brand,
                            size: detail.size ?? base.size,
                            condition: detail.condition ?? base.condition,
                            category: detail.category ?? base.category,
                            department: detail.department ?? base.department,
                            subcategory: detail.subcategory ?? base.subcategory,
                            color: detail.color ?? base.color,
                            style_tags: detail.style_tags.length ? detail.style_tags : base.style_tags,
                            material: detail.material ?? base.material,
                            pattern: detail.pattern ?? base.pattern,
                            created_at: detail.created_at ?? base.created_at,
                            updated_at: detail.updated_at ?? base.updated_at,
                            likes_count: detail.likes_count ?? base.likes_count,
                            comments_count: detail.comments_count ?? base.comments_count,
                            seller_username: detail.seller_username ?? base.seller_username,
                            seller_id: detail.seller_id ?? base.seller_id,
                            seller_display_name: detail.seller_display_name ?? base.seller_display_name,
                            seller_location: detail.seller_location ?? base.seller_location,
                            seller_closet_size: detail.seller_closet_size ?? base.seller_closet_size,
                            seller_last_active: detail.seller_last_active ?? base.seller_last_active,
                            bundle_discount: detail.bundle_discount ?? base.bundle_discount,
                            shipping_discount: detail.seller_bundle_discount_percentage ?? base.shipping_discount,
                            is_sold: detail.is_sold,
                            detailsFetched: true,
                        };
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
        }
    });
    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}

import type { ActorInput, ListingSearchRecord, RunContext } from '../types.js';
import type { WallapopClient } from '../utils/wallapopClient.js';
import { mapSearchItem, mapListingDetail } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const SORT_MAP: Record<string, string> = {
    closest: 'closest',
    newest: 'newest',
    price_low_to_high: 'price_low_to_high',
    price_high_to_low: 'price_high_to_low',
};

export async function runListingSearch(
    input: ActorInput,
    client: WallapopClient,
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

        let nextPage: string | undefined;
        let collected = 0;
        const pending: ListingSearchRecord[] = [];

        while (collected < amount && (await state.canContinue(maxItems))) {
            // Structured catalog path with automatic page fallback
            const result = await client.searchItems(keyword, {
                nextPage,
                orderBy: sortBy,
                minPrice: input.searchMinPrice ?? undefined,
                maxPrice: input.searchMaxPrice ?? undefined,
                condition: input.searchCondition || undefined,
                latitude: input.searchLatitude ?? undefined,
                longitude: input.searchLongitude ?? undefined,
            });

            if (!result.items.length) { ctx.log.info(LogMessages.searchNoMore(collected + 1)); break; }
            ctx.log.info(LogMessages.searchPage(collected + 1, result.items.length));

            for (const item of result.items) {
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
            if (!result.moreAvailable || !result.nextPage) break;
            nextPage = result.nextPage;
            await jitterPause();
        }

        if (fetchDetails && pending.length && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(pending.length));
            let enriched = 0;
            await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                if (!base.slug && !base.item_id) { await ctx.pushData(base, `search:${base.position}`); return; }
                try {
                    const target = base.slug ?? base.item_id!;
                    const detail = await client.getItemDetail(target);
                    if (detail.core) {
                        const full = mapListingDetail(detail.core, detail.page, detail.sellerPage, base.item_url);
                        // Enrich the SAME search row — no duplicates, nothing filtered out
                        const merged: ListingSearchRecord = {
                            ...base,
                            title: full.title ?? base.title,
                            description: full.description ?? base.description,
                            main_image_url: full.main_image_url ?? base.main_image_url,
                            additional_image_urls: full.additional_image_urls.length ? full.additional_image_urls : base.additional_image_urls,
                            status: full.status ?? base.status,
                            current_price: full.current_price ?? base.current_price,
                            original_price: full.original_price ?? base.original_price,
                            discount_percentage: full.discount_percentage ?? base.discount_percentage,
                            brand: full.brand ?? base.brand,
                            size: full.size ?? base.size,
                            condition: full.condition ?? base.condition,
                            category: full.category ?? base.category,
                            department: full.department ?? base.department,
                            subcategory: full.subcategory ?? base.subcategory,
                            color: full.color ?? base.color,
                            style_tags: full.style_tags.length ? full.style_tags : base.style_tags,
                            material: full.material ?? base.material,
                            created_at: full.created_at ?? base.created_at,
                            updated_at: full.updated_at ?? base.updated_at,
                            likes_count: full.likes_count ?? base.likes_count,
                            views_count: full.views_count ?? base.views_count,
                            is_sold: full.is_sold,
                            is_reserved: full.is_reserved ?? base.is_reserved,
                            seller_username: full.seller_username ?? base.seller_username,
                            seller_id: full.seller_id ?? base.seller_id,
                            seller_display_name: full.seller_display_name ?? base.seller_display_name,
                            seller_avatar_url: full.seller_avatar_url ?? base.seller_avatar_url,
                            seller_rating: full.seller_rating ?? base.seller_rating,
                            seller_love_notes_count: full.seller_love_notes_count ?? base.seller_love_notes_count,
                            seller_items_sold: full.seller_items_sold ?? base.seller_items_sold,
                            seller_closet_size: full.seller_closet_size ?? base.seller_closet_size,
                            seller_location: full.seller_location ?? base.seller_location,
                            seller_verified: full.seller_verified ?? base.seller_verified,
                            seller_member_since: full.seller_member_since ?? base.seller_member_since,
                            is_shippable: full.is_shippable ?? base.is_shippable,
                            is_promoted: full.is_promoted ?? base.is_promoted,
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

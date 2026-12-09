import type { ActorInput, ListingSearchRecord, ListingDetailsRecord, RunContext } from '../types.js';
import type { OfferUpClient } from '../utils/offerupClient.js';
import { mapSearchCard, mapListingDetail } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const SORT_MAP: Record<string, string> = {
    relevance: 'best_match',
    newest: '-posted',
    price_low_to_high: 'price',
    price_high_to_low: '-price',
    distance: 'distance',
};

/** Merge enriched detail fields into the original search row — one row, never a duplicate. */
export function mergeSearchRow(
    base: ListingSearchRecord,
    detail: ListingDetailsRecord,
): ListingSearchRecord {
    const pick = <T>(primary: T | null | undefined, fallback: T | null): T | null =>
        primary === null || primary === undefined ? fallback : primary;

    return {
        ...base,
        title: pick(detail.title, base.title),
        description: pick(detail.description, base.description),
        main_image_url: pick(detail.main_image_url, base.main_image_url),
        additional_image_urls: detail.additional_image_urls.length
            ? detail.additional_image_urls
            : base.additional_image_urls,
        status: pick(detail.status, base.status),
        current_price: pick(detail.current_price, base.current_price),
        original_price: pick(detail.original_price, base.original_price),
        discount_percentage: pick(detail.discount_percentage, base.discount_percentage),
        price_drop_amount: pick(detail.price_drop_amount, base.price_drop_amount),
        is_firm_price: pick(detail.is_firm_price, base.is_firm_price),
        shipping_available: pick(detail.shipping_available, base.shipping_available),
        shipping_options: pick(detail.shipping_options, base.shipping_options),
        local_pickup_available: pick(detail.local_pickup_available, base.local_pickup_available),
        brand: pick(detail.brand, base.brand),
        size: pick(detail.size, base.size),
        condition: pick(detail.condition, base.condition),
        condition_text: pick(detail.condition_text, base.condition_text),
        category: pick(detail.category, base.category),
        department: pick(detail.department, base.department),
        subcategory: pick(detail.subcategory, base.subcategory),
        color: pick(detail.color, base.color),
        style_tags: detail.style_tags.length ? detail.style_tags : base.style_tags,
        material: pick(detail.material, base.material),
        item_specifics: pick(detail.item_specifics, base.item_specifics),
        quantity: pick(detail.quantity, base.quantity),
        local_area: pick(detail.local_area, base.local_area),
        distance_miles: pick(detail.distance_miles, base.distance_miles),
        distance_unit: pick(detail.distance_unit, base.distance_unit),
        created_at: pick(detail.created_at, base.created_at),
        updated_at: pick(detail.updated_at, base.updated_at),
        views_count: pick(detail.views_count, base.views_count),
        is_sold: detail.is_sold,
        badges: detail.badges.length ? detail.badges : base.badges,
        seller_id: pick(detail.seller_id, base.seller_id),
        seller_username: pick(detail.seller_username, base.seller_username),
        seller_display_name: pick(detail.seller_display_name, base.seller_display_name),
        seller_verified: pick(detail.seller_verified, base.seller_verified),
        seller_location: pick(detail.seller_location, base.seller_location),
        detailsFetched: true,
    };
}

export async function runListingSearch(
    input: ActorInput,
    client: OfferUpClient,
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
    const radius = String(input.searchRadius ?? '50');
    const sortBy = input.searchSort ? SORT_MAP[input.searchSort] : undefined;
    const condition = input.searchCondition?.trim() || undefined;
    const fetchDetails = input.searchFetchFullDetails === true;
    const location = input.searchLocation;

    ctx.log.info(`Listing Search: ${keywords.length} keyword(s), up to ${amount} result(s) each`);

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword, kwIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (kwIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(keyword, amount));

        const result = await client.searchListings(keyword, {
            radius,
            sort: sortBy,
            condition,
            minPrice: input.searchMinPrice,
            maxPrice: input.searchMaxPrice,
            category: input.searchCategory?.trim() || undefined,
            location,
        });

        if (result.challenged) {
            ctx.log.warning(LogMessages.searchUnavailable);
            return;
        }
        if (result.failed) {
            ctx.log.warning(LogMessages.searchFailed);
            return;
        }
        if (!result.listings.length) {
            ctx.log.warning(LogMessages.searchEmptyArea);
            return;
        }
        ctx.log.info(LogMessages.searchPage(1, result.listings.length));
        if (result.listings.length < amount) {
            ctx.log.info(LogMessages.searchPageLimit(result.listings.length));
        }

        const pending: ListingSearchRecord[] = [];
        let collected = 0;

        for (const card of result.listings) {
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

        if (fetchDetails && pending.length && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(pending.length));
            let enriched = 0;
            await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                if (!base.item_id) {
                    await ctx.pushData(base, `search:${base.position}`);
                    return;
                }
                try {
                    const raw = await client.getListingDetail(base.item_id);
                    if (!raw) {
                        // Enrichment unavailable for this item — still save the card
                        await ctx.pushData(base, `search:${base.item_id}`);
                        return;
                    }
                    const merged = mergeSearchRow(base, mapListingDetail(raw));
                    const ok = await ctx.pushData(merged, `search:${base.item_id}`);
                    if (ok) enriched += 1;
                } catch {
                    ctx.log.warning(LogMessages.enrichFailed(base.item_id));
                    await ctx.pushData(base, `search:${base.item_id}`);
                }
            });
            ctx.log.info(LogMessages.enrichDone(enriched));
        }
    });

    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}

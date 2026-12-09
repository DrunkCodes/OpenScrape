import type { FeatureContext } from '../featureContext.js';
import { mapListingHit } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { ENRICH_CONCURRENCY, KEYWORD_CONCURRENCY, mapWithConcurrency, jitterBetween } from '../utils/concurrency.js';
import { safeErrorMessage } from '../utils/safeLog.js';

/**
 * Pull structured shipping-discount signals off an enriched record when present.
 */
function extractShippingDiscounts(raw: Record<string, unknown>): Record<string, unknown> | null {
    const discounts: Record<string, unknown> = {};
    if (typeof raw.shipping_discount === 'boolean') discounts.hasDiscount = raw.shipping_discount;
    if (raw.discounted_shipping != null) discounts.discountedShipping = raw.discounted_shipping;
    if (raw.shipping_discount_rate != null) discounts.rate = raw.shipping_discount_rate;
    if (raw.combined_shipping_enabled != null) discounts.combinedShipping = raw.combined_shipping_enabled;
    const freeShippingThreshold =
        raw.free_shipping_threshold ?? raw.free_shipping_minimum ?? raw.shipping_free_over;
    if (freeShippingThreshold != null) discounts.freeShippingOver = freeShippingThreshold;
    return Object.keys(discounts).length ? discounts : null;
}

/**
 * Listing Search — live keyword search with brand, size, condition, and price
 * filters. One product = one row. With "Enrich with full listing details" on,
 * the SAME row is hydrated in place (description, fabric/material tags, style
 * tags, full image gallery, seller shipping discounts) — no duplicate rows,
 * no filtered-out partial items.
 */
export async function runListingSearch(fc: FeatureContext): Promise<void> {
    const { client, input, ctx, maxItems } = fc;

    const keywords = input.searchKeywords;
    if (!keywords.length) {
        ctx.log.warning(LogMessages.searchSkipNoKeywords);
        return;
    }

    const amount = Math.min(Math.max(input.searchMaxResults ?? 10, 1), 200);
    const fetchDetails = input.searchFetchFullDetails === true;

    ctx.log.info(
        `Listing Search: ${keywords.length} keyword(s), up to ${KEYWORD_CONCURRENCY} in parallel`
        + (fetchDetails ? ', full details ON (merged into each row)' : ''),
    );

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword, kwIndex) => {
        if (!(await ctx.state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.searchStart(keyword, amount));

        // Small randomized pause between keyword chunks keeps traffic smooth.
        if (kwIndex > 0) await jitterBetween();

        const collected: Awaited<ReturnType<typeof mapListingHit>>[] = [];
        const positionBySource = new Map<string, number>();
        let collectedCount = 0;

        const hitsPerPage = Math.min(amount, 100);
        const totalPages = Math.ceil(amount / hitsPerPage);

        for (let page = 0; page < totalPages; page++) {
            if (!(await ctx.state.canContinue(maxItems))) break;
            if (collectedCount >= amount) break;

            let result: Awaited<ReturnType<typeof client.search>>;
            try {
                result = await client.search({
                    query: keyword,
                    sold: input.searchSoldOnly === true,
                    hitsPerPage,
                    page,
                    minPrice: input.searchMinPrice ?? null,
                    maxPrice: input.searchMaxPrice ?? null,
                    condition: input.searchCondition || null,
                    designer: input.searchDesigner || null,
                    size: input.searchSize || null,
                    strata: input.searchStrata || null,
                    department: input.searchDepartment || null,
                });
            } catch (e) {
                // A failed page never aborts the feature or the run — emit a
                // clean warning and keep working through the remaining keywords.
                ctx.log.warning(`Listing Search: "${keyword}" page ${page + 1} — ${safeErrorMessage(e)}`);
                break;
            }

            if (!result.hits.length) {
                ctx.log.info(LogMessages.searchNoMore(page + 1));
                break;
            }
            ctx.log.info(LogMessages.searchPage(page + 1, result.hits.length));

            for (const hit of result.hits) {
                if (collectedCount >= amount) break;
                if (!(await ctx.state.canContinue(maxItems))) break;

                const id = String(hit.objectID ?? '');
                if (!id) continue;

                collectedCount += 1;
                const record = mapListingHit(hit, 'listing_search', keyword);
                record.position = collectedCount;
                positionBySource.set(id, collectedCount);
                collected.push(record);
            }

            if (page + 1 >= result.nbPages) break;
        }

        // Hydrate each search hit in place and push ONE row per product.
        if (fetchDetails && collected.length && (await ctx.state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(collected.length));
            let enriched = 0;

            await mapWithConcurrency(collected, ENRICH_CONCURRENCY, async (base) => {
                if (!(await ctx.state.canContinue(maxItems))) return;
                const id = base.listingId;
                if (!id) {
                    const ok = await ctx.pushData(base, `search:${base.keyword}:${base.position}`);
                    if (ok) await ctx.state.countFeature('listing_search');
                    return;
                }
                try {
                    const detail = await client.getListing(id);
                    const merged = mapListingHit(detail, 'listing_search', base.keyword ?? '');
                    // Keep search context, mark enrichment, fill gaps from the base card
                    merged.position = positionBySource.get(id) ?? base.position;
                    merged.detailsFetched = true;
                    merged.sellerShippingDiscounts = extractShippingDiscounts(detail);
                    for (const key of Object.keys(base) as (keyof typeof base)[]) {
                        if (key === 'data') continue; // extended block handled separately
                        if (merged[key] == null && base[key] != null) {
                            (merged as unknown as Record<string, unknown>)[key] = base[key];
                        }
                    }
                    const ok = await ctx.pushData(merged, `search:${base.keyword}:${id}`);
                    if (ok) {
                        enriched += 1;
                        await ctx.state.countFeature('listing_search');
                    }
                } catch (e) {
                    ctx.log.warning(`${LogMessages.enrichFailed(id)} (${safeErrorMessage(e)})`);
                    // Still emit the search card so the product is never lost
                    const ok = await ctx.pushData(base, `search:${base.keyword}:${id}`);
                    if (ok) await ctx.state.countFeature('listing_search');
                }
            });

            ctx.log.info(LogMessages.enrichDone(enriched));
        } else {
            for (const record of collected) {
                if (!(await ctx.state.canContinue(maxItems))) break;
                const ok = await ctx.pushData(record, `search:${record.keyword}:${record.listingId}`);
                if (!ok) return;
                await ctx.state.countFeature('listing_search');
            }
        }
    });

    ctx.log.info(LogMessages.searchDone(await ctx.state.getTotalPushed()));
}

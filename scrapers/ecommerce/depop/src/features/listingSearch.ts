import type { ActorInput, ListingSearchRecord, RunContext } from '../types.js';
import type { DepopClient } from '../utils/depopClient.js';
import {
    mapSearchProduct,
    mergeSearchWithFullDetails,
    matchesCondition,
    matchesSize,
    withinPriceRange,
} from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { ENRICH_CONCURRENCY, KEYWORD_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { DepopRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

const SORT_MAP: Record<string, string | undefined> = {
    relevance: undefined,
    newest: 'newly_listed',
    'price-low': 'price_asc',
    'price-high': 'price_desc',
};

function wantsFullDetails(input: ActorInput): boolean {
    return input.searchFetchFullDetails === true || input.enrichResults === true;
}

/** Product pages are addressed by slug, never by the numeric listing id. */
function slugFromUrl(url: string | null | undefined): string | null {
    if (!url) return null;
    const match = /\/products\/([^/?#]+)/i.exec(url);
    return match ? decodeURIComponent(match[1]) : null;
}

export async function runListingSearch(
    input: ActorInput,
    client: DepopClient,
    ctx: RunContext,
    state: DepopRunState,
    maxItems: number,
): Promise<void> {
    const keywords = (input.searchKeywords?.length
        ? input.searchKeywords
        : input.searchKeyword?.trim()
          ? [input.searchKeyword.trim()]
          : []
    )
        .map((keyword) => keyword.trim())
        .filter(Boolean);

    if (!keywords.length) {
        ctx.log.warning(LogMessages.searchSkipNoKeywords);
        return;
    }

    const country = (input.country as 'US' | 'UK' | 'AU') ?? 'US';
    client.setCountry(country);
    const amount = Math.min(Math.max(input.searchMaxResults ?? 20, 1), 200);
    const sort = SORT_MAP[input.searchSort ?? 'relevance'];
    const fetchDetails = wantsFullDetails(input);
    const brand = input.searchBrand?.trim();

    if (brand) ctx.log.info(LogMessages.brandAsKeyword(brand));

    ctx.log.info(
        `Listing Search: ${keywords.length} keyword(s), up to ${KEYWORD_CONCURRENCY} in parallel`
            + (fetchDetails ? ', full details ON (merged into each row)' : ''),
    );

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword) => {
        if (!(await state.canContinue(maxItems))) return;

        const what = brand ? `${keyword} ${brand}`.trim() : keyword;
        ctx.log.info(LogMessages.searchStart(what, country, amount));

        let offsetId: string | undefined;
        let page = 0;
        let collected = 0;
        /** Pending search rows waiting for optional detail merge (one product = one row). */
        const pending: ListingSearchRecord[] = [];
        const seenIds = new Set<string>();

        try {
            while (collected < amount && page < 25 && (await state.canContinue(maxItems))) {
                page += 1;
                const limit = Math.min(24, amount - collected + 8);
                const result = await client.searchProducts({
                    what,
                    limit,
                    offsetId,
                    sort,
                });

                if (!result.objects.length) {
                    ctx.log.info(LogMessages.searchNoMore(page));
                    break;
                }

                ctx.log.info(LogMessages.searchPage(page, result.objects.length));

                let freshOnPage = 0;
                for (const product of result.objects) {
                    if (collected >= amount) break;
                    if (!(await state.canContinue(maxItems))) break;

                    if (!withinPriceRange(product, input.searchMinPrice, input.searchMaxPrice)) continue;
                    if (!matchesCondition(product, input.searchCondition)) continue;
                    if (!matchesSize(product, input.searchSize)) continue;

                    const id = product.id != null ? String(product.id) : String(product.slug ?? '');
                    if (!id || seenIds.has(id)) continue;
                    seenIds.add(id);
                    freshOnPage += 1;

                    collected += 1;
                    const record = mapSearchProduct(product, country, collected);

                    if (!record.brand && brand) record.brand = brand;

                    if (!fetchDetails) {
                        const ok = await ctx.pushData(record, `search:${id}`);
                        if (!ok) return;
                    } else {
                        pending.push(record);
                    }
                }

                // If this page held nothing new, stop instead of looping on the same results.
                if (freshOnPage === 0) break;

                if (result.meta.end || !result.meta.last_offset_id) break;
                offsetId = result.meta.last_offset_id;
            }
        } catch (error) {
            ctx.log.warning(`${LogMessages.catalogReadFailed} (${safeErrorMessage(error)})`);
        }

        // Hydrate each pending search hit and push ONE merged row per product
        if (fetchDetails && pending.length && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(pending.length));

            let detailsSaved = 0;
            await mapWithConcurrency(pending, ENRICH_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                const id = base.listingId;
                const slug = slugFromUrl(base.url);
                if (!id || !slug) {
                    await ctx.pushData(base, `search:pos:${base.position}`);
                    return;
                }
                try {
                    const detail = await client.getProduct(slug);
                    const merged = mergeSearchWithFullDetails(base, detail, country);
                    const ok = await ctx.pushData(merged, `search:${id}`);
                    if (ok) detailsSaved += 1;
                } catch (error) {
                    ctx.log.warning(`${LogMessages.enrichFailed(id)} (${safeErrorMessage(error)})`);
                    // Still emit the search card so the product is not lost
                    await ctx.pushData(base, `search:${id}`);
                }
            });
            ctx.log.info(LogMessages.enrichDone(detailsSaved));
        }
    });

    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}

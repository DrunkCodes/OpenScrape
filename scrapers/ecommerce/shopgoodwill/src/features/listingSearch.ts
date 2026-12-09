import type { ActorInput, ListingSearchRecord, RunContext } from '../types.js';
import type { SgwClient } from '../client/sgwClient.js';
import { searchItemsWithRetry, SortColumn, PAGE_SIZE, type SearchItemRaw } from '../client/api/search.js';
import { getItemDetail } from '../client/api/items.js';
import { enrichWithDetail, normalizeSearchItem } from '../client/normalize.js';
import { LogMessages } from '../utils/actorLog.js';
import { ENRICH_CONCURRENCY, KEYWORD_CONCURRENCY, jitterDelay, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

const SORT_MAP: Record<string, { column: number; descending: boolean }> = {
    relevance: { column: SortColumn.EndingDate, descending: false },
    newest: { column: SortColumn.NewlyListed, descending: true },
    'ending-soonest': { column: SortColumn.EndingDate, descending: false },
    'price-low': { column: SortColumn.BidPrice, descending: false },
    'price-high': { column: SortColumn.BidPrice, descending: true },
    'most-bids': { column: SortColumn.NumberOfBids, descending: true },
};

/** Optional post-filters — only applied when the user actually set them. */
function passesPostFilters(record: ListingSearchRecord, input: ActorInput): boolean {
    if (input.searchMinPrice != null && (record.price ?? 0) < input.searchMinPrice) return false;
    if (input.searchMaxPrice != null && (record.price ?? 0) > input.searchMaxPrice) return false;
    if (input.searchBuyNowOnly && record.buyItNowPrice == null) return false;
    if (input.searchCondition?.trim()) {
        const wanted = input.searchCondition.trim().toLowerCase();
        const condition = (record.condition ?? '').toLowerCase();
        if (!condition.includes(wanted)) return false;
    }
    if (input.searchSize?.trim()) {
        const wanted = input.searchSize.trim().toLowerCase();
        const size = (record.size ?? '').toLowerCase();
        if (!size.includes(wanted)) return false;
    }
    return true;
}

/**
 * The marketplace AND-matches every word, so era/style filler words can make a
 * phrase match nothing. Reduce to the meaningful words (brand + model usually).
 */
function reducePhrase(phrase: string): string | null {
    const filler = /\b(vintage|vtg|90s|80s|70s|y2k|retro|deadstock|rare|used|pre[- ]?owned)\b/gi;
    const reduced = phrase.replace(filler, ' ').replace(/\s+/g, ' ').trim();
    if (reduced && reduced.toLowerCase() !== phrase.toLowerCase()) return reduced;
    const words = phrase.split(' ').filter(Boolean);
    if (words.length > 2) return words.slice(-2).join(' ');
    return null;
}

export async function runListingSearch(
    input: ActorInput,
    client: SgwClient,
    ctx: RunContext,
    state: RunState,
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

    const amount = Math.min(Math.max(input.searchMaxResults ?? 10, 1), 200);
    const sort = SORT_MAP[input.searchSort ?? 'newest'];
    const fetchDetails = input.searchFetchFullDetails === true;

    ctx.log.info(
        `Listing Search: ${keywords.length} keyword(s), up to ${KEYWORD_CONCURRENCY} in parallel`
        + (fetchDetails ? ', full details ON (merged into each row)' : ''),
    );

    /** Collect + enrich one phrase on one session. Returns rows saved. */
    const collectKeyword = async (
        phrase: string,
        sessionSeed: string,
        allowWholeKeywordRetry: boolean,
    ): Promise<number> => {
        ctx.log.info(LogMessages.searchStart(phrase, amount));

        let page = 0;
        let collected = 0;
        let basePosition = 0;
        /** Pending search rows waiting for optional detail merge (one product = one row). */
        const pending: ListingSearchRecord[] = [];

        while (collected < amount && page < 25 && (await state.canContinue(maxItems))) {
            page += 1;

            let items: SearchItemRaw[];
            try {
                const result = await searchItemsWithRetry(
                    client,
                    {
                        searchText: phrase,
                        page,
                        sortColumn: sort.column,
                        sortDescending: sort.descending,
                        searchBuyNowOnly: input.searchBuyNowOnly ? 'true' : '',
                    },
                    // Only page 1 with nothing collected yet is worth a whole-page retry;
                    // later empty pages are a natural end of results.
                    { allowEmptyRetry: page === 1 && collected === 0, sessionSeed },
                );
                items = result.items;
            } catch (e) {
                ctx.log.warning(`Search for "${phrase}" failed (${safeErrorMessage(e)})`);
                if (allowWholeKeywordRetry) throw e;
                return collected;
            }

            if (!items.length) {
                if (page === 1 && collected === 0) {
                    if (allowWholeKeywordRetry) {
                        ctx.log.warning(LogMessages.emptyPageRetry(page));
                        throw new Error('empty page');
                    }
                    ctx.log.info(LogMessages.searchNoMatches(phrase));
                } else {
                    ctx.log.info(LogMessages.searchNoMore(page));
                }
                break;
            }
            ctx.log.info(LogMessages.searchPage(page, items.length));

            for (const item of items) {
                if (collected >= amount) break;
                if (!(await state.canContinue(maxItems))) break;

                basePosition += 1;
                const record = normalizeSearchItem(item, 'listing_search', basePosition);
                if (!passesPostFilters(record, input)) continue;

                collected += 1;
                const id = record.listingId ?? `pos:${basePosition}`;

                if (!fetchDetails) {
                    const ok = await ctx.pushData(record, `search:${id}`);
                    if (!ok) return collected;
                } else {
                    pending.push(record);
                }
            }

            if (items.length < PAGE_SIZE) break;
            await jitterDelay(300);
        }

        // Hydrate each pending search hit and push ONE merged row per product.
        if (fetchDetails && pending.length && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(pending.length));

            let detailsSaved = 0;
            await mapWithConcurrency(pending, ENRICH_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                const id = base.listingId;
                if (!id) {
                    await ctx.pushData(base, `search:pos:${base.position}`);
                    return;
                }
                try {
                    const detail = await getItemDetail(client, Number(id), sessionSeed);
                    const merged = enrichWithDetail(base, detail);
                    const ok = await ctx.pushData(merged, `search:${id}`);
                    if (ok) detailsSaved += 1;
                } catch (e) {
                    ctx.log.warning(`${LogMessages.enrichFailed(id)} (${safeErrorMessage(e)})`);
                    // Still emit the search card so the product is not lost.
                    await ctx.pushData(base, `search:${id}`);
                }
            });
            ctx.log.info(LogMessages.enrichDone(detailsSaved));
        }

        // Small randomized pause between keyword chunks.
        await jitterDelay(400);
        return collected;
    };

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword, index) => {
        if (!(await state.canContinue(maxItems))) return;

        // Stagger keyword starts so identical parallel batches do not trip
        // the source's burst throttling.
        await jitterDelay(index * 800);

        // Fold the brand filter into the search text when no dedicated filter exists.
        const what = input.searchBrand?.trim() && !keyword.toLowerCase().includes(input.searchBrand.trim().toLowerCase())
            ? `${keyword} ${input.searchBrand.trim()}`
            : keyword;

        const sessionSeed = `kw-${index}`;
        const retrySeed = `${sessionSeed}-retry`;

        // Attempt 1 (own stable session) → on transient failure attempt 2 with
        // a fresh session → if still zero matches, one reduced-phrase pass.
        let saved = 0;
        let transientFailure = false;
        try {
            saved = await collectKeyword(what, sessionSeed, true);
        } catch {
            transientFailure = true;
        }

        if (transientFailure) {
            await jitterDelay(2_500);
            try {
                saved = await collectKeyword(what, retrySeed, false);
            } catch {
                return; // give up on this keyword; others continue
            }
        }

        if (saved === 0) {
            const reduced = reducePhrase(what);
            if (reduced) {
                try {
                    const fallbackSaved = await collectKeyword(reduced, retrySeed, false);
                    if (fallbackSaved > 0) {
                        ctx.log.info(LogMessages.searchFallback(what, reduced));
                    }
                } catch {
                    /* nothing more we can do for this keyword */
                }
            }
        }
    });

    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}

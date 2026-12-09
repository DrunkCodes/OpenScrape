import type { ActorInput, ListingSearchRecord, RunContext } from '../types.js';
import type { VestiaireClient, SearchCardData } from '../utils/vestiaireClient.js';
import { mapSearchCard, mergeDetailIntoSearch } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

/** Extra attempts (each on freshly rotated connections) before a keyword is
 *  reported as empty. One keyword lost to a page that never rendered costs
 *  the run far more than a couple of extra attempts. */
const KEYWORD_GRID_RETRIES = 2;

const SORT_MAP: Record<string, string> = {
    relevance: 'relevance',
    newest: 'newest',
    price_low_to_high: 'price_low_to_high',
    price_high_to_low: 'price_high_to_low',
};

/** Documented post-filter: the marketplace does not expose a price parameter. */
function passesPriceFilter(record: { current_price: number | null }, min?: number, max?: number): boolean {
    const price = record.current_price;
    if (min != null && (price == null || price < min)) return false;
    if (max != null && (price == null || price > max)) return false;
    return true;
}

export async function runListingSearch(
    input: ActorInput,
    client: VestiaireClient,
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
    const minPrice = input.searchMinPrice;
    const maxPrice = input.searchMaxPrice;

    ctx.log.info(`Listing Search: ${keywords.length} keyword(s), up to ${amount} result(s) each`);

    /**
     * Stream first, enrich second: every discovered card is written to the
     * dataset immediately, then full details follow as a SECOND row per item
     * (detailsFetched: true — dedupe key `search-detail:<id>`). Consumers get
     * real-time rows during long enrichment runs and can keep either the fast
     * row, the enriched row, or the last row per item_id.
     */
    async function pushKeywordResults(cards: SearchCardData[]): Promise<void> {
        let position = 0;
        const pending: ListingSearchRecord[] = [];

        // Pass 1 — base rows, streamed as they are discovered.
        for (const card of cards) {
            if (!(await state.canContinue(maxItems))) return;
            position += 1;
            const record = mapSearchCard(card, position);

            // Documented post-filter — items outside the requested price
            // window are skipped before the dataset write (and before any
            // charge), so run cost stays predictable.
            if (!passesPriceFilter(record, minPrice, maxPrice)) continue;

            const ok = await ctx.pushData(record, `search:${record.item_id ?? position}`);
            if (!ok) return;
            if (fetchDetails && (record.item_id || record.item_url)) pending.push(record);
        }

        // Pass 2 — full details as separate enriched rows, written as each
        // detail page finishes (nothing buffers behind the slowest item).
        if (fetchDetails && pending.length && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(pending.length));
            let enriched = 0;
            let done = 0;
            const progressStep = pending.length <= 20 ? 1 : Math.ceil(pending.length / 10);
            // A detail page that needs retrying can hold its worker for a minute
            // or more, so report progress on a timer as well as per item: a
            // silent log is indistinguishable from a hung run for the operator.
            const heartbeat = setInterval(() => {
                if (done < pending.length) {
                    ctx.log.info(LogMessages.enrichHeartbeat(done, pending.length));
                }
            }, 30_000);
            try {
                await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
                    try {
                        if (!(await state.canContinue(maxItems))) return;
                        // Nearly out of run budget: keep the fast rows, skip
                        // starting another detail page so the run finishes
                        // instead of dying.
                        if (ctx.deadlineAt != null && Date.now() >= ctx.deadlineAt - 45_000) return;
                        if (!base.item_id && !base.item_url) return;
                        const detail = await client.itemDetail(base.item_url || String(base.item_id));
                        if (detail) {
                            // Second record per item — same row shape, full
                            // detail fields, detailsFetched flips to true.
                            const enrichedRow = mergeDetailIntoSearch(base, detail);
                            const ok = await ctx.pushData(enrichedRow, `search-detail:${base.item_id ?? base.position}`);
                            if (ok) enriched += 1;
                        }
                    } catch {
                        ctx.log.warning(LogMessages.enrichFailed(base.item_id ?? 'unknown'));
                        // The base row is already saved — nothing is lost.
                    } finally {
                        done += 1;
                        if (done % progressStep === 0 || done === pending.length) {
                            ctx.log.info(LogMessages.enrichProgress(done, pending.length));
                        }
                    }
                });
            } finally {
                clearInterval(heartbeat);
            }
            ctx.log.info(LogMessages.enrichDone(enriched));
        }
        ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
    }

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword, kwIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (kwIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(keyword, amount));

        let { cards, total, throttled } = await client.search(keyword, { sortBy, maxResults: amount });

        // An empty results grid is asked for again on fresh connections before
        // this keyword is written off: a search page that never rendered its
        // grid is much more common than a keyword with genuinely no listings,
        // and silently losing a whole keyword is the worst possible outcome.
        for (let attempt = 1; !cards.length && throttled && attempt <= KEYWORD_GRID_RETRIES; attempt += 1) {
            ctx.log.warning(LogMessages.searchThrottled(keyword));
            await client.refreshSessions();
            await new Promise((r) => setTimeout(r, 1_200 * attempt));
            const retry = await client.search(keyword, { sortBy, maxResults: amount });
            cards = retry.cards;
            total = retry.total;
            throttled = retry.throttled;
        }

        if (!cards.length) {
            ctx.log.warning(LogMessages.searchNoResults(keyword));
            return;
        }

        // Only a rendered grid can be trusted for the marketplace's own count —
        // a stalled page can display a bogus "0 items" header.
        if (total != null) ctx.log.info(`Search "${keyword}": ${total} item(s) available on the marketplace`);
        await pushKeywordResults(cards);
    });
}

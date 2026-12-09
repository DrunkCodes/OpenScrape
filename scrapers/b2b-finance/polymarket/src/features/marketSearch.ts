import type { ActorInput, MarketSearchRecord, RunContext } from '../types.js';
import type { PolymarketClient } from '../utils/polymarketClient.js';
import { mapMarketSearch, mapMarketDetails } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runMarketSearch(
    input: ActorInput,
    client: PolymarketClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
    collectCids?: string[],
): Promise<void> {
    const queries = (input.searchQueries?.length
        ? input.searchQueries
        : input.searchQuery?.trim()
          ? [input.searchQuery.trim()]
          : []
    )
        .map((k) => k.trim())
        .filter(Boolean);

    if (!queries.length) {
        ctx.log.warning(LogMessages.searchSkipNoQueries);
        return;
    }

    const amount = Math.min(Math.max(input.searchMaxResults ?? 10, 1), 100);
    const includeClosed = input.searchIncludeClosed === true;
    const fetchDetails = input.searchFetchFullDetails === true;

    ctx.log.info(`Market Search: ${queries.length} querie(s), up to ${amount} market(s) each`);

    await mapWithConcurrency(queries, KEYWORD_CONCURRENCY, async (query, qi) => {
        if (!(await state.canContinue(maxItems))) return;
        if (qi > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(query, amount));

        const markets = await client.searchMarkets(query, amount, includeClosed);
        if (!markets.length) {
            ctx.log.info(LogMessages.searchNoMore(1));
            return;
        }
        ctx.log.info(LogMessages.searchPage(1, markets.length));

        let position = 0;
        const pending: MarketSearchRecord[] = [];
        for (const flat of markets) {
            if (!(await state.canContinue(maxItems))) return;
            position += 1;
            const record = mapMarketSearch(flat, position);
            if (record.condition_id) collectCids?.push(record.condition_id);
            if (!fetchDetails) {
                const ok = await ctx.pushData(record, `search:${record.condition_id ?? record.market_id ?? position}`);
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
                try {
                    let orderBook: Record<string, unknown> | null = null;
                    if (input.includeOrderBook && base.condition_id) {
                        const full = await client.getMarketByConditionId(base.condition_id);
                        const tids = full?.clobTokenIds;
                        const ids: string[] = Array.isArray(tids)
                            ? tids.map(String)
                            : typeof tids === 'string'
                              ? (() => {
                                    try {
                                        const p: unknown = JSON.parse(tids);
                                        return Array.isArray(p) ? p.map(String) : [];
                                    } catch {
                                        return [];
                                    }
                                })()
                              : [];
                        orderBook = await client.getOrderBookSnapshot(ids);
                    }
                    const merged: MarketSearchRecord = { ...base, detailsFetched: true };
                    if (orderBook) (merged as unknown as Record<string, unknown>).order_book = orderBook;
                    void mapMarketDetails;
                    const ok = await ctx.pushData(merged, `search:${base.condition_id ?? base.market_id}`);
                    if (ok) enriched += 1;
                } catch {
                    ctx.log.warning(LogMessages.enrichFailed(base.condition_id ?? 'unknown'));
                    await ctx.pushData(base, `search:${base.condition_id ?? base.market_id}`);
                }
            });
            ctx.log.info(LogMessages.enrichDone(enriched));
        }
    });
    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}

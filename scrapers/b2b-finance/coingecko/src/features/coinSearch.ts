import type { ActorInput, RunContext } from '../types.js';
import type { CoinGeckoClient } from '../utils/coingeckoClient.js';
import { mapSearchCoin } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runCoinSearch(
    input: ActorInput,
    client: CoinGeckoClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const queries = (input.searchQueries ?? []).map((q) => q.trim()).filter(Boolean);
    if (!queries.length) {
        ctx.log.warning(LogMessages.searchSkipNoQueries);
        return;
    }
    const amount = Math.min(Math.max(input.coinSearchMaxResults ?? 10, 1), 25);
    const vs = (input.vsCurrency ?? 'usd').toLowerCase();
    const enrich = input.coinSearchFetchFullDetails === true;

    ctx.log.info(`Coin Search: ${queries.length} querie(s), up to ${amount} result(s) each`);

    for (let qi = 0; qi < queries.length; qi += 1) {
        if (!(await state.canContinue(maxItems))) break;
        const query = queries[qi];
        if (qi > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(query, amount));

        const coins = await client.searchCoins(query);
        const slice = coins.slice(0, amount);
        if (!slice.length) {
            ctx.log.info(`Coin Search "${query}": no matches`);
            continue;
        }

        if (!enrich) {
            let pos = 0;
            for (const coin of slice) {
                if (!(await state.canContinue(maxItems))) break;
                pos += 1;
                const record = mapSearchCoin(coin, pos, vs);
                const ok = await ctx.pushData(record, `search:${query}:${record.coin_id ?? pos}`);
                if (!ok) return;
            }
        } else {
            ctx.log.info(LogMessages.enrichStart(slice.length));
            let enriched = 0;
            const base = slice.map((coin, i) => mapSearchCoin(coin, i + 1, vs));
            await mapWithConcurrency(base, DETAIL_CONCURRENCY, async (row) => {
                if (!(await state.canContinue(maxItems))) return;
                if (!row.coin_id) {
                    await ctx.pushData(row, `search:${query}:${row.position}`);
                    return;
                }
                try {
                    const detail = await client.getCoinDetail(row.coin_id);
                    let market: Record<string, unknown> | null = null;
                    if (detail) {
                        const md = (detail.market_data ?? {}) as Record<string, unknown>;
                        const cur = ((md.current_price ?? {}) as Record<string, unknown>)[vs]
                            ?? ((md.current_price ?? {}) as Record<string, unknown>).usd;
                        const cap = ((md.market_cap ?? {}) as Record<string, unknown>)[vs]
                            ?? ((md.market_cap ?? {}) as Record<string, unknown>).usd;
                        market = { current_price: cur, market_cap: cap };
                    }
                    const merged = mapSearchCoin(
                        { id: row.coin_id, symbol: row.symbol, name: row.name, market_cap_rank: null, large: row.image },
                        row.position, vs, market, detail,
                    );
                    // Preserve rank + image from the fast card when detail lacks them
                    if (merged.market_cap_rank == null) merged.market_cap_rank = row.market_cap_rank;
                    if (!merged.image) merged.image = row.image;
                    const ok = await ctx.pushData(merged, `search:${query}:${row.coin_id}`);
                    if (ok && detail) enriched += 1;
                } catch {
                    ctx.log.warning(LogMessages.enrichFailed(row.coin_id ?? 'unknown'));
                    await ctx.pushData(row, `search:${query}:${row.coin_id}`);
                }
            });
            ctx.log.info(LogMessages.enrichDone(enriched));
        }
    }

    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}

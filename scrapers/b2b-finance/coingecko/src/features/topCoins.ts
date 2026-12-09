import type { ActorInput, RunContext, TopCoinsRecord } from '../types.js';
import type { CoinGeckoClient } from '../utils/coingeckoClient.js';
import { mapMarketCoin } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runTopCoins(
    input: ActorInput,
    client: CoinGeckoClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const limit = Math.min(Math.max(input.topCoinsLimit ?? 10, 1), 250);
    const vs = (input.vsCurrency ?? 'usd').toLowerCase();
    const order = input.topCoinsOrder ?? 'market_cap_desc';
    const category = (input.topCoinsCategory ?? '').trim() || undefined;
    const enrich = input.topCoinsFetchFullDetails === true;

    ctx.log.info(LogMessages.topStart(limit, vs.toUpperCase()));

    const perPage = Math.min(limit, 250);
    const pending: TopCoinsRecord[] = [];
    let position = 0;
    let page = 1;

    while (position < limit && (await state.canContinue(maxItems))) {
        const items = await client.getMarkets({ vsCurrency: vs, order, perPage, page, category });
        if (!items.length) {
            ctx.log.info(LogMessages.topNoMore(page));
            break;
        }
        ctx.log.info(LogMessages.topPage(page, items.length));
        for (const item of items) {
            if (position >= limit) break;
            if (!(await state.canContinue(maxItems))) break;
            position += 1;
            const record = mapMarketCoin(item, position, vs);
            if (!enrich) {
                const ok = await ctx.pushData(record, `top:${record.coin_id ?? position}`);
                if (!ok) return;
            } else {
                pending.push(record);
            }
        }
        if (items.length < perPage) break;
        page += 1;
    }

    if (enrich && pending.length && (await state.canContinue(maxItems))) {
        ctx.log.info(LogMessages.enrichStart(pending.length));
        let enriched = 0;
        await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
            if (!(await state.canContinue(maxItems))) return;
            if (!base.coin_id) {
                await ctx.pushData(base, `top:${base.position}`);
                return;
            }
            try {
                const detail = await client.getCoinDetail(base.coin_id);
                const merged = detail
                    ? mapMarketCoin(
                        {
                            id: base.coin_id, symbol: base.symbol, name: base.name,
                            image: base.image, current_price: base.current_price,
                            market_cap: base.market_cap, market_cap_rank: base.market_cap_rank,
                            fully_diluted_valuation: base.fully_diluted_valuation,
                            total_volume: base.total_volume, high_24h: base.high_24h,
                            low_24h: base.low_24h, price_change_24h: base.price_change_24h,
                            price_change_percentage_24h: base.price_change_percentage_24h,
                            market_cap_change_24h: base.market_cap_change_24h,
                            market_cap_change_percentage_24h: base.market_cap_change_percentage_24h,
                            circulating_supply: base.circulating_supply,
                            total_supply: base.total_supply, max_supply: base.max_supply,
                            ath: base.ath, ath_change_percentage: base.ath_change_percentage,
                            ath_date: base.ath_date, atl: base.atl,
                            atl_change_percentage: base.atl_change_percentage, atl_date: base.atl_date,
                            last_updated: base.last_updated,
                        },
                        base.position, vs, detail,
                    )
                    : base;
                const ok = await ctx.pushData(merged, `top:${base.coin_id}`);
                if (ok && detail) enriched += 1;
            } catch {
                ctx.log.warning(LogMessages.enrichFailed(base.coin_id ?? 'unknown'));
                await ctx.pushData(base, `top:${base.coin_id}`);
            }
        });
        ctx.log.info(LogMessages.enrichDone(enriched));
    }

    ctx.log.info(LogMessages.topDone(await state.getTotalPushed()));
}

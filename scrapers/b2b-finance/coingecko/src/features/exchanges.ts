import type { ActorInput, RunContext } from '../types.js';
import type { CoinGeckoClient } from '../utils/coingeckoClient.js';
import { mapExchange } from '../utils/mapping.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runExchanges(
    input: ActorInput,
    client: CoinGeckoClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const limit = Math.min(Math.max(input.exchangesLimit ?? 10, 1), 100);
    ctx.log.info(LogMessages.exchangesStart(limit));

    const perPage = Math.min(limit, 100);
    let position = 0;
    let page = 1;
    while (position < limit && (await state.canContinue(maxItems))) {
        const items = await client.getExchanges(perPage, page);
        if (!items.length) break;
        for (const item of items) {
            if (position >= limit) break;
            if (!(await state.canContinue(maxItems))) break;
            position += 1;
            const record = mapExchange(item, position);
            const ok = await ctx.pushData(record, `exchange:${record.exchange_id ?? position}`);
            if (!ok) return;
        }
        if (items.length < perPage) break;
        page += 1;
    }

    ctx.log.info(LogMessages.exchangesDone(position));
}

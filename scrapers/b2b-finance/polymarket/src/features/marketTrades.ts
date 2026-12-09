import type { ActorInput, RunContext } from '../types.js';
import type { PolymarketClient } from '../utils/polymarketClient.js';
import { mapTrade } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runMarketTrades(
    input: ActorInput,
    client: PolymarketClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const cids = (input.conditionIds ?? []).map((c) => c.trim()).filter(Boolean);
    if (!cids.length) {
        ctx.log.warning(LogMessages.tradesSkip);
        return;
    }
    const max = Math.min(Math.max(input.tradesMaxPerMarket ?? 30, 1), 200);

    await mapWithConcurrency(cids, SELLER_CONCURRENCY, async (cid, idx) => {
        if (!(await state.canContinue(maxItems))) return;
        if (idx > 0) await jitterPause();
        ctx.log.info(LogMessages.tradesStart(cid, max));
        const rows = await client.getMarketTrades(cid, max);
        let position = 0;
        for (const row of rows.slice(0, max)) {
            if (!(await state.canContinue(maxItems))) return;
            position += 1;
            const record = mapTrade(row, position);
            const ok = await ctx.pushData(
                record,
                `trades:${cid}:${String(row.transactionHash ?? row.timestamp ?? position)}`,
            );
            if (!ok) return;
        }
    });
    ctx.log.info(LogMessages.tradesDone(await state.getTotalPushed()));
}

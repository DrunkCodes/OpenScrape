import type { ActorInput, RunContext } from '../types.js';
import type { VintedClient } from '../utils/vintedClient.js';
import { mapSoldComp } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { resolveMarket } from '../utils/vintedClient.js';

export async function runSoldHistory(
    input: ActorInput,
    client: VintedClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const targets = [...(input.soldItemUrls ?? []), ...(input.soldItemIds ?? [])].filter(Boolean);
    if (!targets.length) { ctx.log.warning(LogMessages.soldSkip); return; }
    const maxSold = Math.min(Math.max(input.soldMaxItems ?? 30, 1), 1000);
    const limited = targets.slice(0, maxSold);
    const market = resolveMarket(input.country);

    ctx.log.info(LogMessages.soldStart(limited.length));

    await mapWithConcurrency(limited, DETAIL_CONCURRENCY, async (target, index) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const detail = await client.getItemDetail(target);
            if (!detail) { ctx.log.warning(LogMessages.soldMissing(target)); return; }
            const record = mapSoldComp(detail.fields, detail.url, market, index + 1);
            const ok = await ctx.pushData(record, `sold:${record.item_id ?? detail.url}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.soldFailed(target));
        }
    });

    ctx.log.info(LogMessages.soldDone(await state.getTotalPushed()));
}

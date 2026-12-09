import type { ActorInput, RunContext } from '../types.js';
import type { CoinGeckoClient } from '../utils/coingeckoClient.js';
import { mapTrending } from '../utils/mapping.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runTrending(
    _input: ActorInput,
    client: CoinGeckoClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    ctx.log.info(LogMessages.trendingStart);
    const items = await client.getTrending();
    let position = 0;
    for (const item of items) {
        if (!(await state.canContinue(maxItems))) break;
        position += 1;
        const record = mapTrending(item, position);
        const ok = await ctx.pushData(record, `trending:${record.coin_id ?? position}`);
        if (!ok) return;
    }
    ctx.log.info(LogMessages.trendingDone(position));
}

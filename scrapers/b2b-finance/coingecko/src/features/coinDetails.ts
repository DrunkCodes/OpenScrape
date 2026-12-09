import type { ActorInput, RunContext } from '../types.js';
import type { CoinGeckoClient } from '../utils/coingeckoClient.js';
import { coinIdFromUrl } from '../utils/coingeckoClient.js';
import { mapCoinDetail } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runCoinDetails(
    input: ActorInput,
    client: CoinGeckoClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const ids = new Set<string>();
    for (const id of input.coinIds ?? []) {
        const clean = id.trim().toLowerCase();
        if (clean) ids.add(clean);
    }
    for (const url of input.coinUrls ?? []) {
        const fromUrl = coinIdFromUrl(url);
        if (fromUrl) ids.add(fromUrl);
    }
    const targets = [...ids];
    if (!targets.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }
    const vs = (input.vsCurrency ?? 'usd').toLowerCase();
    ctx.log.info(LogMessages.detailsStart(targets.length));

    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (id) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const detail = await client.getCoinDetail(id);
            if (!detail) {
                ctx.log.warning(LogMessages.detailsMissing(id));
                return;
            }
            const record = mapCoinDetail(detail, vs);
            await ctx.pushData(record, `details:${id}`);
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(id));
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}

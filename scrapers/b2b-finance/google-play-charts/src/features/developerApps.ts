import type { ActorInput, RunContext } from '../types.js';
import type { GooglePlayClient } from '../utils/googlePlayClient.js';
import { mapDeveloperCard } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runDeveloperApps(
    input: ActorInput,
    client: GooglePlayClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const hl = (input.language ?? 'en').trim() || 'en';
    const gl = (input.country ?? 'US').trim().toUpperCase() || 'US';
    const queries = [...(input.developerIds ?? []), ...(input.developerUrls ?? [])]
        .map((q) => q.trim())
        .filter(Boolean);

    if (!queries.length) {
        ctx.log.warning(LogMessages.developerSkip);
        return;
    }
    const amount = Math.min(Math.max(input.developerMaxApps ?? 30, 1), 200);

    await mapWithConcurrency(queries, SELLER_CONCURRENCY, async (query, qIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (qIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.developerStart(query, amount));
        try {
            const { developerName, cards } = await client.getDeveloperApps(query, hl, gl);
            if (!cards.length) {
                ctx.log.warning(LogMessages.developerNotFound(query));
                return;
            }
            let position = 0;
            for (const card of cards.slice(0, amount)) {
                if (!(await state.canContinue(maxItems))) break;
                position += 1;
                const record = mapDeveloperCard(card, query, developerName, position);
                const ok = await ctx.pushData(record, `developer:${query}:${record.appId ?? position}`);
                if (!ok) return;
            }
        } catch {
            ctx.log.warning(LogMessages.developerNotFound(query));
        }
    });
    ctx.log.info(LogMessages.developerDone(await state.getTotalPushed()));
}

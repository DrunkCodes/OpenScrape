import type { ActorInput, RunContext } from '../types.js';
import type { GooglePlayClient } from '../utils/googlePlayClient.js';
import { mapSearchCard, enrichSearchCard } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import type { AppSearchRecord } from '../types.js';

export async function runAppSearch(
    input: ActorInput,
    client: GooglePlayClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const queries = (input.searchQueries?.length
        ? input.searchQueries
        : input.searchQuery?.trim()
          ? [input.searchQuery.trim()]
          : [])
        .map((q) => q.trim())
        .filter(Boolean);

    if (!queries.length) {
        ctx.log.warning(LogMessages.searchSkipNoQueries);
        return;
    }

    const hl = (input.language ?? 'en').trim() || 'en';
    const gl = (input.country ?? 'US').trim().toUpperCase() || 'US';
    const amount = Math.min(Math.max(input.searchMaxResults ?? 10, 1), 100);
    const fetchDetails = input.searchFetchFullDetails === true;

    ctx.log.info(`App Search: ${queries.length} querie(s), up to ${amount} result(s) each`);

    await mapWithConcurrency(queries, KEYWORD_CONCURRENCY, async (query, qIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (qIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(query, amount));

        let cards;
        try {
            cards = await client.searchApps(query, hl, gl);
        } catch {
            ctx.log.warning(LogMessages.searchNoMore(1));
            return;
        }

        if (!cards.length) {
            ctx.log.info(LogMessages.searchNoMore(1));
            return;
        }
        ctx.log.info(LogMessages.searchPage(1, cards.length));

        const pending: AppSearchRecord[] = [];
        let position = 0;
        for (const card of cards.slice(0, amount)) {
            if (!(await state.canContinue(maxItems))) break;
            position += 1;
            const record = mapSearchCard(card, position);
            if (!fetchDetails) {
                const ok = await ctx.pushData(record, `search:${record.appId ?? `${query}:${position}`}`);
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
                if (!base.appId) {
                    await ctx.pushData(base, `search:${query}:${base.position}`);
                    return;
                }
                try {
                    const detail = await client.getAppDetails(base.appId, hl, gl);
                    if (detail) {
                        const merged = enrichSearchCard(base, detail);
                        const ok = await ctx.pushData(merged, `search:${base.appId}`);
                        if (ok) enriched += 1;
                    } else {
                        await ctx.pushData(base, `search:${base.appId}`);
                    }
                } catch {
                    ctx.log.warning(LogMessages.enrichFailed(base.appId ?? 'unknown'));
                    await ctx.pushData(base, `search:${base.appId ?? base.position}`);
                }
            });
            ctx.log.info(LogMessages.enrichDone(enriched));
        }
    });
    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}

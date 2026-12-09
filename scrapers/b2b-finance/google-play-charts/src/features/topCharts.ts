import type { ActorInput, ChartCollection, RunContext, TopChartsRecord } from '../types.js';
import type { GooglePlayClient } from '../utils/googlePlayClient.js';
import { mapChartEntry, enrichChartCard } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const COLLECTION_KEYS: Record<ChartCollection, string> = {
    top_free: 'topselling_free',
    top_paid: 'topselling_paid',
    top_grossing: 'topgrossing',
};

const COLLECTION_LABELS: Record<ChartCollection, string> = {
    top_free: 'Top free',
    top_paid: 'Top paid',
    top_grossing: 'Top grossing',
};

export async function runTopCharts(
    input: ActorInput,
    client: GooglePlayClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const collections = input.chartCollections?.length ? input.chartCollections : ['top_free' as ChartCollection];
    const category = (input.chartCategory ?? 'GAME').trim().toUpperCase() || 'GAME';
    const hl = (input.language ?? 'en').trim() || 'en';
    const gl = (input.country ?? 'US').trim().toUpperCase() || 'US';
    const amount = Math.min(Math.max(input.chartsMaxResults ?? 10, 1), 200);
    const fetchDetails = input.chartsFetchFullDetails === true;

    ctx.log.info(`Top Charts [${category}]: ${collections.length} chart(s), up to ${amount} app(s) each`);

    await mapWithConcurrency(collections, KEYWORD_CONCURRENCY, async (collection, cIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (cIndex > 0) await jitterPause();
        const label = COLLECTION_LABELS[collection] ?? collection;
        const key = COLLECTION_KEYS[collection];
        if (!key) {
            ctx.log.warning(`Top Charts [${label}]: unsupported chart — skipped`);
            return;
        }
        ctx.log.info(LogMessages.chartsStart(`${label} (${category})`, amount));

        let entries;
        try {
            entries = await client.fetchChart(key, category, amount, hl, gl);
        } catch {
            ctx.log.warning(LogMessages.chartsNoMore(`${label} (${category})`));
            return;
        }
        if (!entries.length) {
            ctx.log.info(LogMessages.chartsNoMore(`${label} (${category})`));
            return;
        }

        const pending: TopChartsRecord[] = [];
        let rank = 0;
        for (const entry of entries.slice(0, amount)) {
            if (!(await state.canContinue(maxItems))) break;
            rank += 1;
            const record = mapChartEntry(entry, `${label} ${category}`, rank);
            if (!fetchDetails) {
                const ok = await ctx.pushData(record, `charts:${collection}:${category}:${record.appId ?? rank}`);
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
                    await ctx.pushData(base, `charts:${collection}:${base.chartRank}`);
                    return;
                }
                try {
                    const detail = await client.getAppDetails(base.appId, hl, gl);
                    if (detail) {
                        const merged = enrichChartCard(base, detail);
                        const ok = await ctx.pushData(merged, `charts:${collection}:${category}:${base.appId}`);
                        if (ok) enriched += 1;
                    } else {
                        await ctx.pushData(base, `charts:${collection}:${category}:${base.appId}`);
                    }
                } catch {
                    ctx.log.warning(LogMessages.enrichFailed(base.appId ?? 'unknown'));
                    await ctx.pushData(base, `charts:${collection}:${category}:${base.appId ?? base.chartRank}`);
                }
            });
            ctx.log.info(LogMessages.enrichDone(enriched));
        }
    });
    ctx.log.info(LogMessages.chartsDone(await state.getTotalPushed()));
}

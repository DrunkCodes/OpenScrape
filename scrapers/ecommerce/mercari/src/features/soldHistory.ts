import type { ActorInput, RunContext } from '../types.js';
import type { MercariClient } from '../utils/mercariClient.js';
import { mapItemRecord } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { KEYWORD_CONCURRENCY, mapWithConcurrency, jitterDelay } from '../utils/concurrency.js';
import type { MercariRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

export async function runSoldHistory(
    input: ActorInput,
    client: MercariClient,
    ctx: RunContext,
    state: MercariRunState,
    maxItems: number,
): Promise<void> {
    const country = (input.country as 'US' | 'JP') ?? 'US';
    client.setCountry(country);

    const sellerIds = (input.sellerIds ?? []).map((s) => s.trim()).filter(Boolean);
    if (!sellerIds.length) {
        ctx.log.warning('Sold Comps: no seller IDs provided');
        return;
    }

    const maxPerSeller = Math.min(Math.max(input.soldMaxItems ?? 30, 1), 200);

    let sellerIndex = 0;
    await mapWithConcurrency(sellerIds, KEYWORD_CONCURRENCY, async (sellerId) => {
        if (!(await state.canContinue(maxItems))) return;

        if (sellerIndex > 0) await jitterDelay();
        sellerIndex += 1;

        ctx.log.info(LogMessages.soldHistoryStart(sellerId, maxPerSeller));

        let pageToken = '';
        let page = 0;
        let collected = 0;

        while (collected < maxPerSeller && page < 25 && (await state.canContinue(maxItems))) {
            page += 1;

            try {
                const result = await client.getUserItems(sellerId, {
                    pageSize: Math.min(30, maxPerSeller - collected + 8),
                    pageToken,
                    status: 'STATUS_SOLD_OUT',
                });

                if (!result.items.length) break;

                for (const item of result.items) {
                    if (collected >= maxPerSeller) break;
                    if (!(await state.canContinue(maxItems))) break;

                    collected += 1;
                    const record = mapItemRecord(item, country, 'sold_history', collected);
                    const ok = await ctx.pushData(record, `sold:${sellerId}:${item.id}`);
                    if (!ok) return;
                }

                if (!result.hasNext || !result.nextPageToken) break;
                pageToken = result.nextPageToken;
            } catch (error) {
                ctx.log.warning(`Sold comps ${sellerId} page ${page} paused: ${safeErrorMessage(error)}`);
                break;
            }
        }
    });

    ctx.log.info(LogMessages.soldHistoryDone(await state.getTotalPushed()));
}

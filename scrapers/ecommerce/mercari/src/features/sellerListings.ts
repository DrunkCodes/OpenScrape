import type { ActorInput, RunContext } from '../types.js';
import type { MercariClient } from '../utils/mercariClient.js';
import { mapItemRecord } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { KEYWORD_CONCURRENCY, mapWithConcurrency, jitterDelay } from '../utils/concurrency.js';
import type { MercariRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

export async function runSellerListings(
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
        ctx.log.warning('Closet Listings: no seller IDs provided');
        return;
    }

    const maxPerSeller = Math.min(Math.max(input.sellerMaxListings ?? 30, 1), 500);

    let closetIndex = 0;
    await mapWithConcurrency(sellerIds, KEYWORD_CONCURRENCY, async (sellerId) => {
        if (!(await state.canContinue(maxItems))) return;

        if (closetIndex > 0) await jitterDelay();
        closetIndex += 1;

        ctx.log.info(LogMessages.sellerListingsStart(sellerId, maxPerSeller));

        let pageToken = '';
        let page = 0;
        let collected = 0;

        while (collected < maxPerSeller && page < 25 && (await state.canContinue(maxItems))) {
            page += 1;

            try {
                const result = await client.getUserItems(sellerId, {
                    pageSize: Math.min(30, maxPerSeller - collected + 8),
                    pageToken,
                    status: 'STATUS_ON_SALE',
                });

                if (!result.items.length) break;

                for (const item of result.items) {
                    if (collected >= maxPerSeller) break;
                    if (!(await state.canContinue(maxItems))) break;

                    collected += 1;
                    const record = mapItemRecord(item, country, 'closet_listings', collected);
                    const ok = await ctx.pushData(record, `seller:${sellerId}:${item.id}`);
                    if (!ok) return;
                }

                if (!result.hasNext || !result.nextPageToken) break;
                pageToken = result.nextPageToken;
            } catch (error) {
                ctx.log.warning(`Closet ${sellerId} page ${page} paused: ${safeErrorMessage(error)}`);
                break;
            }
        }
    });

    ctx.log.info(LogMessages.sellerListingsDone(await state.getTotalPushed()));
}

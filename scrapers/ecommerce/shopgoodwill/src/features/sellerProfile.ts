import type { SellerProfileRecord, RunContext } from '../types.js';
import type { SgwClient } from '../client/sgwClient.js';
import { getSellerItemsCount, getSellerProfile } from '../client/api/sellers.js';
import { resolveRegion } from '../client/normalize.js';
import { LogMessages } from '../utils/actorLog.js';
import { SELLER_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

export async function runSellerProfile(
    sellerIds: string[],
    client: SgwClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    if (!sellerIds.length) {
        ctx.log.warning(LogMessages.sellerProfileSkip);
        return;
    }

    ctx.log.info(`Seller Profile: ${sellerIds.length} seller(s), up to ${SELLER_CONCURRENCY} in parallel`);

    await mapWithConcurrency(sellerIds, SELLER_CONCURRENCY, async (sellerId) => {
        if (!(await state.canContinue(maxItems))) return;

        const label = `seller ${sellerId}`;
        ctx.log.info(LogMessages.sellerProfileStart(label));

        try {
            const profile = await getSellerProfile(client, sellerId);

            // Fall back to a live inventory probe when the profile lacks counts.
            let itemsCount: number | null = null;
            try {
                itemsCount = await getSellerItemsCount(client, sellerId);
            } catch {
                /* optional */
            }

            const numericId = Number(sellerId);
            const rating: number | null = null;

            const record: SellerProfileRecord = {
                featureType: 'seller_profile',
                scrapedAt: new Date().toISOString(),
                url: `https://shopgoodwill.com/seller/${sellerId}`,
                sellerId,
                sellerName: profile?.companyName ?? resolveRegion(Number.isNaN(numericId) ? null : numericId),
                displayName: profile?.companyName ?? null,
                bio: profile?.missionStatement ?? null,
                sellerRating: rating,
                sellerRatingScale:
                    rating != null && rating > 5.5 ? 'percent_0_100' : rating != null ? 'stars_0_5' : null,
                sellerItemsCount: itemsCount,
                sellerLocation: [profile?.city, profile?.state].filter(Boolean).join(', ') || null,
                openItemCount: itemsCount,
                goodwillRegion: resolveRegion(Number.isNaN(numericId) ? null : numericId),
                data: {
                    returnPolicy: profile?.returnPolicy ?? null,
                    customerService: profile?.customerService ?? null,
                    street: profile?.street ?? null,
                    zip: profile?.zip ?? null,
                },
            };

            await ctx.pushData(record, `profile:${sellerId}`);
        } catch (e) {
            ctx.log.warning(`${LogMessages.sellerProfileFailed(label)} (${safeErrorMessage(e)})`);
        }
    });

    ctx.log.info(LogMessages.sellerProfileDone(await state.getTotalPushed()));
}

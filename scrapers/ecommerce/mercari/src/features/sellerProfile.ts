import type { ActorInput, RunContext } from '../types.js';
import type { MercariClient } from '../utils/mercariClient.js';
import { mapSellerProfile } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { KEYWORD_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { MercariRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

export async function runSellerProfile(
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
        ctx.log.warning('Seller Profile: no seller IDs provided');
        return;
    }

    await mapWithConcurrency(sellerIds, KEYWORD_CONCURRENCY, async (sellerId) => {
        if (!(await state.canContinue(maxItems))) return;

        ctx.log.info(LogMessages.sellerProfileStart(sellerId));

        try {
            const user = await client.getUser(sellerId);
            if (user) {
                const record = mapSellerProfile(user, country);
                await ctx.pushData(record, `profile:${sellerId}`);
            } else {
                ctx.log.warning(`Seller ${sellerId} not found`);
            }
        } catch (error) {
            ctx.log.warning(`Seller ${sellerId} unavailable: ${safeErrorMessage(error)}`);
        }
    });

    ctx.log.info(LogMessages.sellerProfileDone);
}

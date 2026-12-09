import type { ActorInput, RunContext } from '../types.js';
import type { TheRealRealClient } from '../utils/theRealRealClient.js';
import { mapDesignerProfile } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { safeErrorMessage } from '../utils/safeLog.js';

/**
 * Designer profile: live inventory depth plus published sold-archive depth.
 * TheRealReal exposes no per-seller closet surface, so the designer (brand)
 * is the profile identity — featureType stays seller_profile.
 */
export async function runSellerProfile(
    input: ActorInput,
    client: TheRealRealClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const sellers = (input.sellerUsernames ?? []).map((v) => v.trim()).filter(Boolean);
    if (!sellers.length) {
        ctx.log.warning(LogMessages.sellerProfileSkip);
        return;
    }
    ctx.log.info(`Designer Profile: fetching ${sellers.length} designer profile(s)`);

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (seller) => {
        if (!(await state.canContinue(maxItems))) return;
        const designer = client.resolveDesigner(seller);
        if (!designer) {
            ctx.log.warning(LogMessages.sellerProfileFailed(seller));
            return;
        }
        ctx.log.info(LogMessages.sellerProfileStart(designer.name));
        try {
            const [active, sold] = await Promise.all([
                client.searchProducts({ designerId: designer.id, availability: 'available', limit: 1 }),
                client.searchProducts({ designerId: designer.id, availability: 'sold', limit: 1 }),
            ]);
            const record = mapDesignerProfile(designer, active.total, sold.total);
            const ok = await ctx.pushData(record, `profile:${designer.slug}`);
            if (!ok) return;
        } catch (error) {
            ctx.log.warning(`${LogMessages.sellerProfileFailed(designer.name)} (${safeErrorMessage(error)})`);
        }
    });

    ctx.log.info(LogMessages.sellerProfileDone(await state.getTotalPushed()));
}

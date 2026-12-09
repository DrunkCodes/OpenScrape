import type { ActorInput, RunContext } from '../types.js';
import type { WallapopClient } from '../utils/wallapopClient.js';
import { mapUserProfile } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runSellerProfile(
    input: ActorInput, client: WallapopClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const usernames = input.sellerUsernames ?? [];
    if (!usernames.length) { ctx.log.warning(LogMessages.sellerProfileSkip); return; }
    ctx.log.info(`Seller Profile: fetching ${usernames.length} profile(s)`);

    await mapWithConcurrency(usernames, SELLER_CONCURRENCY, async (handle) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.sellerProfileStart(handle));
        try {
            const full = await client.getUserProfileFull(handle);
            if (!full) { ctx.log.warning(LogMessages.sellerProfileFailed(handle)); return; }

            // The page payload carries storefront-level stats; layer it in.
            const pageUser = (full.page?.user as Record<string, unknown> | undefined) ?? {};
            const merged: Record<string, unknown> = {
                ...full.profile,
                ...pageUser,
                stats: full.page?.userStats ?? full.profile.stats,
            };
            const webSlug = typeof merged.webSlug === 'string' && merged.webSlug
                ? merged.webSlug
                : (typeof merged.web_slug === 'string' ? merged.web_slug : handle);
            const url = `https://es.wallapop.com/user/${webSlug}`;

            const record = mapUserProfile(merged, full.page, handle, url);
            const ok = await ctx.pushData(record, `profile:${handle}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.sellerProfileFailed(handle));
        }
    });
    ctx.log.info(LogMessages.sellerProfileDone(await state.getTotalPushed()));
}

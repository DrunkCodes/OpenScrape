import type { FeatureContext } from '../featureContext.js';
import { mapSellerProfile } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterBetween } from '../utils/concurrency.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { GrailedClientError } from '../utils/grailedClient.js';

/**
 * Seller Profile — reseller stats: love notes, items sold, closet size,
 * verification, bio details.
 */
export async function runSellerProfile(fc: FeatureContext): Promise<void> {
    const { client, input, ctx, maxItems } = fc;

    const usernames = input.sellerUsernames;
    if (!usernames.length) {
        ctx.log.warning(LogMessages.sellerProfileSkip);
        return;
    }

    ctx.log.info(`Seller Profile: ${usernames.length} seller(s), up to ${SELLER_CONCURRENCY} in parallel`);

    await mapWithConcurrency(usernames, SELLER_CONCURRENCY, async (username, sellerIndex) => {
        if (!(await ctx.state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterBetween();

        ctx.log.info(LogMessages.sellerProfileStart(username));
        try {
            const profile = await client.getSellerProfile(username);
            const feedback = Array.isArray(profile.feedback)
                ? (profile.feedback as Array<Record<string, unknown>>)
                : Array.isArray(profile.love_notes)
                  ? (profile.love_notes as Array<Record<string, unknown>>)
                  : null;

            const record = mapSellerProfile(profile, feedback);
            const ok = await ctx.pushData(record, `profile:${record.sellerId ?? username}`);
            if (ok) await ctx.state.countFeature('seller_profile');
        } catch (e) {
            if (e instanceof GrailedClientError && e.kind === 'not_found') {
                ctx.log.warning(LogMessages.sellerNotFound(username));
            } else {
                ctx.log.warning(`${LogMessages.sellerProfileFailed(username)} (${safeErrorMessage(e)})`);
            }
        }
    });

    ctx.log.info(LogMessages.sellerProfileDone(await ctx.state.getTotalPushed()));
}

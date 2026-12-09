import type { FeatureContext } from '../featureContext.js';
import { mapListingHit } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterBetween } from '../utils/concurrency.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { GrailedClientError } from '../utils/grailedClient.js';

/**
 * Closet Listings — full active inventory of any reseller/thrift closet,
 * for tracking competitor stock. One row per listing.
 */
export async function runClosetListings(fc: FeatureContext): Promise<void> {
    const { client, input, ctx, maxItems } = fc;

    const usernames = input.sellerUsernames;
    if (!usernames.length) {
        ctx.log.warning(LogMessages.closetSkip);
        return;
    }

    const maxPerSeller = Math.min(Math.max(input.sellerMaxListings ?? 30, 1), 500);

    ctx.log.info(`Closet Listings: ${usernames.length} seller(s), up to ${SELLER_CONCURRENCY} in parallel`);

    await mapWithConcurrency(usernames, SELLER_CONCURRENCY, async (username, sellerIndex) => {
        if (!(await ctx.state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterBetween();

        ctx.log.info(LogMessages.closetStart(username, maxPerSeller));

        try {
            const profile = await client.getSellerProfile(username);
            const sellerId = Number(profile.id ?? 0) || null;
            if (sellerId == null) {
                ctx.log.warning(LogMessages.sellerNotFound(username));
                return;
            }

            let collected = 0;
            let page = 0;

            while (collected < maxPerSeller && page < 25) {
                if (!(await ctx.state.canContinue(maxItems))) break;

                const result = await client.search({
                    query: '',
                    hitsPerPage: Math.min(maxPerSeller - collected, 100),
                    page,
                    sellerId,
                });
                page += 1;

                if (!result.hits.length) break;

                for (const hit of result.hits) {
                    if (collected >= maxPerSeller) break;
                    if (!(await ctx.state.canContinue(maxItems))) break;

                    const id = String(hit.objectID ?? '');
                    if (!id) continue;

                    collected += 1;
                    const record = mapListingHit(hit, 'closet_listings', username);
                    record.position = collected;
                    const ok = await ctx.pushData(record, `closet:${username}:${id}`);
                    if (!ok) return;
                    await ctx.state.countFeature('closet_listings');
                }

                ctx.log.info(LogMessages.closetPage(username, page, result.hits.length));
                if (page >= result.nbPages) break;
            }

            ctx.log.info(LogMessages.closetUserDone(username, collected));
        } catch (e) {
            if (e instanceof GrailedClientError && e.kind === 'not_found') {
                ctx.log.warning(LogMessages.sellerNotFound(username));
            } else {
                ctx.log.warning(`Could not load closet: @${username} (${safeErrorMessage(e)})`);
            }
        }
    });

    ctx.log.info(LogMessages.closetDone(await ctx.state.getTotalPushed()));
}

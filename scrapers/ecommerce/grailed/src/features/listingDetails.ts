import type { FeatureContext } from '../featureContext.js';
import { mapListingHit } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import { safeErrorMessage } from '../utils/safeLog.js';

/**
 * Listing Details — full product records for specific listing IDs or URLs.
 */
export async function runListingDetails(fc: FeatureContext): Promise<void> {
    const { client, input, ctx, maxItems } = fc;

    const targets = input.listingUrls;
    if (!targets.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }

    ctx.log.info(LogMessages.detailsStart(targets.length));

    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (target) => {
        if (!(await ctx.state.canContinue(maxItems))) return;
        try {
            const detail = await client.getListing(target);
            const record = mapListingHit(detail, 'listing_details', target);
            record.detailsFetched = true;
            const ok = await ctx.pushData(record, `details:${record.listingId ?? target}`);
            if (ok) await ctx.state.countFeature('listing_details');
        } catch (e) {
            ctx.log.warning(`${LogMessages.detailsFailed(target)} (${safeErrorMessage(e)})`);
        }
    });

    ctx.log.info(LogMessages.detailsDone(await ctx.state.getTotalPushed()));
}

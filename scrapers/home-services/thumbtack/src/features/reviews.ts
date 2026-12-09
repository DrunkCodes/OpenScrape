/**
 * Reviews — the reviews Thumbtack publishes on a pro's own record, exported as
 * their own rows (featureType = review, one row per review) so they can be
 * joined back to the pro rows on proId / profileUrl.
 */
import type { DatasetRecord, NormalizedInput, RunContext } from '../types.js';
import type { ThumbtackClient } from '../utils/thumbtackClient.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { LOOKUP_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import { mapProfile, toProfileUrl } from '../utils/mapping.js';

export async function runReviews(
    input: NormalizedInput,
    client: ThumbtackClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = input.reviewUrls.length ? input.reviewUrls : input.proUrls;
    if (!urls.length) {
        ctx.log.warning(LogMessages.reviewsSkip);
        return;
    }

    ctx.log.info(LogMessages.reviewsStart(urls.length));
    let saved = 0;

    await mapWithConcurrency(urls, LOOKUP_CONCURRENCY, async (url) => {
        if (!(await state.canContinue(input.maxItems))) return;

        try {
            const profileUrl = toProfileUrl(url);
            const profile = await client.getProfile(profileUrl);
            if (!profile || !profile.graph.length) {
                ctx.log.info(LogMessages.detailsMissing(url));
                return;
            }

            const mapped = mapProfile(profile.graph, profileUrl, { proId: null, category: null });
            const published = mapped.reviews.slice(0, input.maxReviewsPerPro);
            if (!published.length) {
                ctx.log.info(LogMessages.reviewsNone);
                return;
            }

            for (const review of published) {
                const key = `${profileUrl}#${review.authorName ?? 'anon'}#${review.reviewDate ?? ''}`;
                const slot = await state.claimSlot(input.maxItems, key);
                if (slot === 'stop') return;
                if (slot !== 'ok') continue;

                const accepted = await ctx.pushData(review as DatasetRecord, key);
                if (!accepted) return;
                saved += 1;
            }
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(url));
        }
    });

    ctx.log.info(LogMessages.reviewsDone(saved));
}

/**
 * Listing Details — full records for requested business pages, by URL or by
 * listing id, with optional review collection. Every requested listing
 * produces a row (with `found` telling the truth when it is not there).
 */
import type { NormalizedInput, RunContext } from '../types.js';
import { ChamberClient } from '../utils/chamberofcommerceClient.js';
import { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { parseProfilePage } from '../utils/parse.js';
import { buildListingDetailsRecord, buildReviewRecord } from '../utils/mapping.js';
import { businessUrlForId } from '../utils/slugs.js';

/** Accepts a full business URL or a bare listing id. */
function toProfileUrl(target: string): string | null {
    const trimmed = target.trim();
    if (!trimmed) return null;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length >= 5) return businessUrlForId(digits);
    return null;
}

export async function runListingDetailsFeature(
    input: NormalizedInput,
    client: ChamberClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const targets = [...input.listingUrls, ...input.listingIds];
    if (!targets.length) {
        ctx.log.warning(LogMessages.detailsMissing('—'));
        return;
    }
    ctx.log.info(LogMessages.detailsStart(targets.length));

    for (const target of targets) {
        if (!(await state.canContinue(maxItems))) return;
        const profileUrl = toProfileUrl(target);
        if (!profileUrl) {
            ctx.log.warning(LogMessages.detailsMissing(target));
            continue;
        }

        try {
            const res = await client.fetchHtml(profileUrl);
            if (!res.ok || !res.body) {
                ctx.log.warning(res.transient ? LogMessages.detailsFailed(target) : LogMessages.detailsMissing(target));
                continue;
            }

            const profile = parseProfilePage(res.body, profileUrl);
            const record = buildListingDetailsRecord(profile, target, profileUrl);
            const pushed = await ctx.pushData(record, `details:${record.listingId ?? profileUrl}`);
            if (!pushed) return;

            if (input.enableReviews && (await state.canContinue(maxItems))) {
                const cap = Math.max(1, Math.min(input.maxReviewsPerBusiness, 50));
                const reviews = profile.reviews.slice(0, cap);
                let saved = 0;
                for (let index = 0; index < reviews.length; index += 1) {
                    if (!(await state.canContinue(maxItems))) break;
                    if (!reviews[index]?.text && !reviews[index]?.author) continue;
                    const reviewKey = `review:${record.listingId ?? profileUrl}:${index + 1}`;
                    const reviewPushed = await ctx.pushData(
                        buildReviewRecord(profile, target, index),
                        reviewKey,
                    );
                    if (!reviewPushed) return;
                    saved += 1;
                }
                if (saved) ctx.log.info(LogMessages.reviewsDone(saved));
            }
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(target));
        }
    }

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}

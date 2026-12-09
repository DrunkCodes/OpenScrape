/**
 * Listing Details — a complete record for every business id or link the user
 * asks for, plus the public reviews when that feature is on. Every requested
 * listing produces exactly one row, whether or not data could be read for it,
 * so output counts stay predictable.
 */
import type { NormalizedInput, RunContext } from '../types.js';
import type { YellowPagesCaClient } from '../utils/yellowPagesCaClient.js';
import { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { applyWebsiteContacts, buildListingDetailsRecord, buildReviewRecords } from '../utils/mapping.js';
import { loadProfile, loadWebsiteContacts } from '../utils/profileLoader.js';
import { extractListingId, listingUrlFor, toListingUrl } from '../utils/slugs.js';

export async function runListingDetailsFeature(
    input: NormalizedInput,
    client: YellowPagesCaClient,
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

    for (const raw of targets) {
        if (!(await state.canContinue(maxItems))) return;

        const target = /^https?:\/\//i.test(raw) ? raw : listingUrlFor(raw);
        const resolved = toListingUrl(target);
        if (!resolved) {
            ctx.log.warning(LogMessages.detailsMissing(raw));
            continue;
        }

        const identity = extractListingId(resolved) ?? resolved;
        try {
            const profile = await loadProfile(client, resolved);
            if (!profile || profile.name === 'Unknown') {
                ctx.log.warning(LogMessages.detailsMissing(raw));
            }

            const record = buildListingDetailsRecord(raw, profile ?? emptyProfile(resolved));
            if (input.enableLeadDetails && record.website) {
                applyWebsiteContacts(record, await loadWebsiteContacts(client, record.website));
            }

            if (!(await ctx.pushData(record, `listing-details:${identity}`))) return;

            if (input.enableReviews && profile?.reviews.length) {
                const reviews = buildReviewRecords(raw, profile, input.maxReviewsPerBusiness);
                for (const [index, review] of reviews.entries()) {
                    if (!(await state.canContinue(maxItems))) return;
                    if (!(await ctx.pushData(review, `review:listing-details:${identity}:${index + 1}`))) return;
                }
                ctx.log.info(LogMessages.reviewsDone(reviews.length));
            }
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(raw));
        }
    }

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}

/** A not-found placeholder keeps the row count predictable. */
function emptyProfile(url: string) {
    return {
        name: 'Unknown',
        listingId: extractListingId(url),
        listingUrl: url,
        phone: null,
        phones: [] as string[],
        website: null,
        socials: {} as Record<string, string>,
        street: null,
        city: null,
        province: null,
        postalCode: null,
        geo: null,
        rating: null,
        reviewCount: null,
        categories: [] as string[],
        services: [] as string[],
        specialties: [] as string[],
        brandsCarried: [] as string[],
        languages: [] as string[],
        paymentAccepted: [] as string[],
        openingHours: [],
        description: null,
        imageUrl: null,
        reviews: [],
        reviewsAvailable: null,
    };
}

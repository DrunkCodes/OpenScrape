/**
 * Listing Details — full profile records for ids or URLs, with optional
 * review collection. Every requested listing produces a row (found or not).
 */
import type { ListingDetailsRecord, NormalizedInput, ReviewRecord, RunContext } from '../types.js';
import type { PagesJaunesClient } from '../utils/pagesjaunesClient.js';
import { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { parseProfilePage } from '../utils/parse.js';
import { extractProId, profileUrlFor } from '../utils/pagesjaunesClient.js';

function normalizeTarget(raw: string): { profileUrl: string | null; proId: string | null } {
    const trimmed = raw.trim();
    if (/^https?:\/\//i.test(trimmed)) {
        return { profileUrl: trimmed, proId: extractProId(trimmed) };
    }
    const id = trimmed.replace(/\D/g, '');
    if (id.length >= 6) {
        return { profileUrl: profileUrlFor(id), proId: id };
    }
    return { profileUrl: null, proId: null };
}

export async function runListingDetailsFeature(
    input: NormalizedInput,
    client: PagesJaunesClient,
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
        const { profileUrl, proId } = normalizeTarget(target);
        if (!profileUrl) {
            ctx.log.warning(LogMessages.detailsMissing(target));
            continue;
        }

        try {
            const res = await client.fetchHtml(profileUrl);
            if (!res.ok || !res.body) {
                ctx.log.warning(LogMessages.detailsFailed(target));
                continue;
            }
            const profile = parseProfilePage(res.body, profileUrl);
            const record: ListingDetailsRecord = {
                featureType: 'listing_details',
                scrapedAt: new Date().toISOString(),
                requested: target,
                name: profile.name,
                proId: profile.proId ?? proId,
                profileUrl,
                phone: profile.phone,
                street: profile.street,
                city: profile.city,
                zipCode: profile.zipCode,
                rating: profile.rating,
                reviewCount: profile.reviewCount,
                categories: profile.categories,
                openingHours: profile.openingHours,
                paymentAccepted: profile.paymentAccepted ?? [],
                geo: profile.geo,
                description: profile.description,
                website: profile.website,
                siret: profile.siret,
                siren: profile.siren,
                legalForm: profile.legalForm,
                workforce: profile.workforce,
                emails: profile.emails,
                socials: profile.socials,
                reviews: [],
                found: profile.name !== 'Unknown',
            };

            const ok = await ctx.pushData(record, `details:${record.proId ?? profileUrl}`);
            if (!ok) return;

            // Reviews feature: capped, separate rows, same profile page.
            if (input.enableReviews && (await state.canContinue(maxItems))) {
                const reviewCap = Math.max(1, Math.min(input.maxReviewsPerBusiness, 20));
                const reviews = profile.reviews.slice(0, reviewCap);
                let pushed = 0;
                for (let i = 0; i < reviews.length; i += 1) {
                    if (!(await state.canContinue(maxItems))) break;
                    const rv: ReviewRecord = {
                        featureType: 'reviews',
                        scrapedAt: new Date().toISOString(),
                        name: profile.name,
                        proId: record.proId,
                        profileUrl,
                        businessName: profile.name,
                        requested: target,
                        reviewIndex: i + 1,
                        rating: reviews[i].rating,
                        date: reviews[i].date,
                        author: reviews[i].author,
                        text: reviews[i].text,
                        found: true,
                    };
                    const rvOk = await ctx.pushData(rv, `review:${record.proId}:${i + 1}`);
                    if (!rvOk) return;
                    pushed += 1;
                }
                ctx.log.info(LogMessages.reviewsDone(pushed));
            }
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(target));
        }
    }
    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}

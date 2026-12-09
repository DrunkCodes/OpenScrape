/**
 * Company URLs feature: collect full details for specific company pages — ideal
 * for enriching a list you already have, and the fastest way to pull one
 * company's profile, reviews, and contact details.
 */

import type { CompanyRecord, DatasetRecord, NormalizedInput, RunContext } from '../types.js';
import type { ClutchClient } from '../utils/clutchClient.js';
import type { RunState } from '../utils/runState.js';
import { absoluteUrl, cleanProfileUrl, extractProfileId, isCompanyProfileUrl } from '../utils/urls.js';
import { mergeRecord, parseCompanyProfile, parseReviews } from '../utils/parse.js';
import { capReviews, finaliseRecord } from '../utils/mapping.js';
import { applyLeadDetails } from '../utils/leadDetails.js';
import { LogMessages } from '../utils/actorLog.js';
import { safeErrorMessage } from '../utils/safeLog.js';

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: ClutchClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = (input.scrapeUrls ?? []).filter(Boolean);
    if (!urls.length) return;

    for (const raw of urls) {
        if (!state.canContinue()) break;

        const profileUrl = cleanProfileUrl(absoluteUrl(raw.trim()));
        if (!isCompanyProfileUrl(profileUrl)) {
            ctx.log.warning('Skipping a link that is not a supported company page.');
            continue;
        }

        try {
            const { body, status } = await client.fetchHtml(profileUrl);
            if (status === 404) {
                ctx.log.warning(LogMessages.urlFailed());
                continue;
            }
            if (status !== 200 || !body) {
                ctx.log.warning(LogMessages.urlFailed());
                continue;
            }

            const base: CompanyRecord = {
                type: 'company',
                platform: 'clutch',
                featureType: 'scrape_by_url',
                name: '',
                profileUrl,
                profileId: extractProfileId(profileUrl),
                detailsFetched: false,
                reviewsFetched: false,
                leadDetails: false,
                source: 'url',
                scrapedAt: new Date().toISOString(),
            };

            let rec = mergeRecord(base, parseCompanyProfile(body));
            if (!rec.name) {
                ctx.log.warning(LogMessages.urlFailed());
                continue;
            }
            rec.detailsFetched = true;

            if (input.enableReviews) {
                rec = mergeRecord(rec, { reviews: capReviews(parseReviews(body), input.reviewsPerCompany) });
                rec.reviewsFetched = true;
            }

            if (input.enableLeadDetails) {
                rec = (await applyLeadDetails(client, rec)).record;
            }

            const key = rec.profileId || rec.profileUrl;
            const slot = state.claimSlot(key);
            if (slot !== 'push') continue;

            const { reviewsTarget, ...clean } = rec;
            void reviewsTarget;
            await ctx.pushData(finaliseRecord(clean as CompanyRecord) as DatasetRecord, key);
        } catch (error) {
            ctx.log.warning(LogMessages.urlFailed());
            ctx.log.warning(safeErrorMessage(error));
        }
    }
}

/**
 * Company URLs feature: collect full details for specific company pages —
 * ideal for enriching a list you already have.
 */

import type { BusinessRecord, DatasetRecord, NormalizedInput, RunContext } from '../types.js';
import type { BrownbookClient } from '../utils/brownbookClient.js';
import type { RunState } from '../utils/runState.js';
import { absoluteUrl, businessUrl, cleanProfileUrl, extractBusinessId, isBusinessUrl, slugify } from '../utils/urls.js';
import { mapDetail, mapSearchRow, mergeRecord } from '../utils/parse.js';
import { enrichFromWebsite } from '../utils/contacts.js';
import { LogMessages, safeErrorMessage } from '../utils/actorLog.js';

export async function runScrapeByUrlFeature(
    input: NormalizedInput,
    client: BrownbookClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = (input.scrapeUrls ?? []).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning('Company URLs enabled but the URL list is empty.');
        return;
    }

    const enrichLead = input.enableLeadDetails === true;

    for (const raw of urls) {
        if (!state.canContinue()) break;
        const profileUrl = cleanProfileUrl(absoluteUrl(raw.trim()));
        if (!isBusinessUrl(profileUrl)) {
            ctx.log.warning('Skipping a URL that is not a supported company link.');
            continue;
        }
        const businessId = extractBusinessId(profileUrl);
        if (!businessId) {
            ctx.log.warning(LogMessages.urlFailed());
            continue;
        }
        try {
            const detail = await client.fetchDetail(businessId);
            if (!detail) {
                ctx.log.warning(LogMessages.urlFailed());
                continue;
            }
            const slug = profileUrl.split('/').filter(Boolean).pop() || slugify(String(detail.name ?? ''));
            const base: BusinessRecord = {
                type: 'business',
                platform: 'brownbook',
                featureType: 'scrape_by_url',
                name: 'Unknown',
                profileUrl: businessUrl(businessId, slug),
                profileId: businessId,
                source: 'url',
                detailsFetched: false,
                leadDetails: false,
                scrapedAt: new Date().toISOString(),
            };
            let rec = mergeRecord(base, mapSearchRow(detail, {}, 'scrape_by_url') ?? {});
            if (!rec.name || rec.name === 'Unknown') continue;
            rec = mergeRecord(rec, mapDetail(detail));
            rec.detailsFetched = true;

            if (enrichLead && rec.website) {
                try {
                    rec = mergeRecord(rec, await enrichFromWebsite(client, rec));
                    rec.leadDetails = true;
                } catch {
                    rec.leadDetails = false;
                }
            }

            const key = rec.profileId || rec.profileUrl;
            const slot = state.claimSlot(key);
            if (slot !== 'push') continue;
            ctx.log.info(LogMessages.urlLoaded(rec.name));
            await ctx.pushData(rec as DatasetRecord, key);
        } catch (e) {
            ctx.log.warning(LogMessages.urlFailed());
            ctx.log.warning(safeErrorMessage(e));
        }
    }
}

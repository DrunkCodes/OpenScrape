/**
 * Company URLs feature: collect full details for specific company pages —
 * ideal for enriching a list you already have.
 */

import type { BusinessRecord, DatasetRecord, NormalizedInput, RunContext } from '../types.js';
import type { MantaClient } from '../utils/mantaClient.js';
import type { RunState } from '../utils/runState.js';
import { absoluteUrl, cleanProfileUrl, extractCompanyId, isCompanyUrl } from '../utils/urls.js';
import { mergeRecord, parseCompanyPage } from '../utils/parse.js';
import { enrichFromWebsite } from '../utils/contacts.js';
import { LogMessages, safeErrorMessage } from '../utils/actorLog.js';

export async function runScrapeByUrlFeature(
    input: NormalizedInput,
    client: MantaClient,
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
        if (!isCompanyUrl(profileUrl)) {
            ctx.log.warning('Skipping a URL that is not a supported company link.');
            continue;
        }
        try {
            const { body, status } = await client.fetchHtml(profileUrl);
            if (status !== 200) {
                ctx.log.warning(LogMessages.urlFailed());
                continue;
            }
            const base: BusinessRecord = {
                type: 'business',
                platform: 'manta',
                featureType: 'scrape_by_url',
                name: 'Unknown',
                profileUrl,
                profileId: extractCompanyId(profileUrl) || undefined,
                source: 'url',
                detailsFetched: false,
                leadDetails: false,
                scrapedAt: new Date().toISOString(),
            };
            let rec = mergeRecord(base, parseCompanyPage(body, base));
            if (!rec.name || rec.name === 'Unknown') {
                const title = body.match(/<title[^>]*>([^<|–]+)/i)?.[1]?.trim();
                if (title) rec.name = title.replace(/[-,–].*$/, '').trim();
            }
            if (!rec.name || rec.name === 'Unknown') continue;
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

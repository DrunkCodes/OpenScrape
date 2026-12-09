/**
 * Scrape-by-URL feature: full details for specific professional profile URLs.
 */

import type { ActorInput, DatasetRecord, ProRecord, RunContext } from '../types.js';
import type { BarkClient } from '../utils/barkClient.js';
import type { RunState } from '../utils/runState.js';
import { absoluteUrl, extractProfileId, isProfileUrl } from '../utils/slugs.js';
import { parseProfileSidebar, parseProfileAbout, parseProfileReviews, mergeRecord } from '../utils/parse.js';
import { enrichPro } from '../utils/enrich.js';
import { LogMessages, safeErrorMessage } from '../utils/actorLog.js';

export async function runScrapeByUrlFeature(
    input: ActorInput,
    client: BarkClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = (input.scrapeUrls ?? []).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning('Profile URLs enabled but the URL list is empty.');
        return;
    }

    const enrich = input.enableLeadDetails === true;

    for (const raw of urls) {
        if (!state.canContinue()) break;
        const profileUrl = absoluteUrl(raw.trim());
        if (!isProfileUrl(profileUrl)) {
            ctx.log.warning('Skipping a URL that is not a supported profile link.');
            continue;
        }
        try {
            const { body, status } = await client.fetchHtml(profileUrl);
            if (status !== 200) {
                ctx.log.warning(LogMessages.urlFailed());
                continue;
            }
            const base: ProRecord = {
                type: 'pro',
                platform: 'bark',
                featureType: 'scrape_by_url',
                name: 'Unknown',
                profileUrl,
                profileId: extractProfileId(profileUrl),
                source: 'url',
                leadDetails: false,
                scrapedAt: new Date().toISOString(),
            };
            let rec = mergeRecord(base, {
                ...parseProfileSidebar(body),
                ...parseProfileAbout(body),
                detailsFetched: true,
            });
            const reviews = parseProfileReviews(body);
            if (reviews && reviews.length) rec.cardReviews = reviews;
            if (!rec.name || rec.name === 'Unknown') {
                const title = body.match(/<title[^>]*>([^<|]+)/i)?.[1]?.trim();
                if (title) rec.name = title.replace(/\s*\|\s*Bark.*$/i, '').trim();
            }
            if (!rec.name || rec.name === 'Unknown') continue;
            if (enrich) {
                rec = await enrichPro(client, rec);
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

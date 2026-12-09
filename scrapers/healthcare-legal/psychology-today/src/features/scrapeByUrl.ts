/**
 * Scrape-by-URL feature, ported from the proven LeadzKit implementation.
 */

import type { ActorInput, DatasetRecord, RunContext, TherapistRecord } from '../types.js';
import type { PtClient } from '../utils/ptClient.js';
import type { RunState } from '../utils/runState.js';
import { absoluteUrl, extractProfileId } from '../utils/slugs.js';
import { parseProfileHtml, mergeRecord } from '../utils/parse.js';
import { enrichProfile } from '../utils/enrich.js';
import { LogMessages, safeErrorMessage } from '../utils/actorLog.js';

export async function runScrapeByUrlFeature(
    input: ActorInput,
    client: PtClient,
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
        if (!/psychologytoday\.com/i.test(profileUrl)) {
            ctx.log.warning('Skipping a URL that is not a supported profile link.');
            continue;
        }
        try {
            const { body, status } = await client.fetchHtml(profileUrl);
            if (status !== 200) {
                ctx.log.warning(LogMessages.urlFailed());
                continue;
            }
            const base: TherapistRecord = {
                type: 'therapist',
                platform: 'psychologytoday',
                featureType: 'scrape_by_url',
                name: 'Unknown',
                profileUrl,
                profileId: extractProfileId(profileUrl),
                source: 'url',
                leadDetails: false,
                scrapedAt: new Date().toISOString(),
            };
            let rec = mergeRecord(base, parseProfileHtml(body, base));
            if (!rec.name || rec.name === 'Unknown') {
                const title = body.match(/<title[^>]*>([^<|]+)/i)?.[1]?.trim();
                if (title) rec.name = title.replace(/,.*$/, '').trim();
            }
            if (!rec.name || rec.name === 'Unknown') continue;
            if (enrich) {
                rec = await enrichProfile(client, rec);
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

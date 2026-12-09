/**
 * Scrape-by-URL feature, ported from the proven sibling implementation.
 */

import type { DatasetRecord, NormalizedInput, RunContext, BusinessRecord } from '../types.js';
import type { GelbeSeitenClient } from '../utils/gelbeSeitenClient.js';
import type { RunState } from '../utils/runState.js';
import { absoluteUrl, extractBusinessId } from '../utils/urls.js';
import { mergeRecord, parseDetailPage, parseReviews } from '../utils/parse.js';
import { enrichFromWebsite } from '../utils/contacts.js';
import { LogMessages, safeErrorMessage } from '../utils/actorLog.js';

const MAX_REVIEWS = 10;

export async function runScrapeByUrlFeature(
    input: NormalizedInput,
    client: GelbeSeitenClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = (input.scrapeUrls ?? []).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning('Listing URLs enabled but the URL list is empty.');
        return;
    }

    const enrichLead = input.enableLeadDetails === true;
    const enrichReviews = input.enableReviews === true;

    for (const raw of urls) {
        if (!state.canContinue()) break;
        const profileUrl = absoluteUrl(raw.trim());
        if (!/gelbeseiten\.de/i.test(profileUrl)) {
            ctx.log.warning('Skipping a URL that is not a supported listing link.');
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
                platform: 'gelbeseiten',
                featureType: 'scrape_by_url',
                name: 'Unknown',
                profileUrl,
                profileId: extractBusinessId(profileUrl) || undefined,
                source: 'url',
                detailsFetched: false,
                leadDetails: false,
                scrapedAt: new Date().toISOString(),
            };
            let rec = mergeRecord(base, parseDetailPage(body, base));
            if (!rec.name || rec.name === 'Unknown') {
                const title = body.match(/<title[^>]*>([^<|]+)/i)?.[1]?.trim();
                if (title) rec.name = title.replace(/[-–].*$/, '').trim();
            }
            if (!rec.name || rec.name === 'Unknown') continue;
            rec.detailsFetched = true;
            if (enrichReviews) {
                const reviews = parseReviews(body).slice(0, MAX_REVIEWS);
                if (reviews.length) rec.reviews = reviews;
            }
            if (enrichLead && rec.website) {
                try {
                    const leadPatch = await enrichFromWebsite(client, rec);
                    rec = mergeRecord(rec, leadPatch);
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

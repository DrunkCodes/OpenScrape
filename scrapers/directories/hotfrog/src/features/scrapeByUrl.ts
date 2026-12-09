/** Scrape by URL — accepts Hotfrog business profile URLs. */
import type { BusinessRecord, DatasetRecord, NormalizedInput } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import type { HotfrogClient } from '../utils/hotfrogClient.js';
import { mergeRecord, parseProfilePage } from '../utils/parse.js';
import { RunState } from '../utils/runState.js';
import { absoluteUrl, domainForCountry, extractBusinessId, isHotfrogProfileUrl } from '../utils/slugs.js';
import type { FeatureContext } from './search.js';

export async function runScrapeByUrlFeature(input: NormalizedInput, client: HotfrogClient, ctx: FeatureContext): Promise<void> {
    const urls = input.scrapeUrls.filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeSkipNoUrls);
        return;
    }
    const domain = domainForCountry(input.country);
    const state = new RunState(input.maxItems);

    for (const raw of urls) {
        if (!ctx.state.canContinue() || !state.canContinue()) break;
        const profileUrl = absoluteUrl(raw.trim(), domain);
        if (!isHotfrogProfileUrl(profileUrl)) {
            ctx.log.warning(LogMessages.scrapeSkipNotProfile);
            continue;
        }
        try {
            const { body, status } = await client.fetchHtml(profileUrl);
            if (status !== 200) {
                ctx.log.warning(LogMessages.scrapeUnavailable);
                continue;
            }
            const base: BusinessRecord = {
                type: 'business',
                featureType: 'scrape_by_url',
                platform: 'hotfrog',
                name: 'Unknown',
                profileUrl,
                businessId: extractBusinessId(profileUrl),
                country: input.country,
                detailsFetched: false,
                scrapedAt: new Date().toISOString(),
            };
            let rec = mergeRecord(base, parseProfilePage(body, base, domain));
            if (!input.enableLeadDetails) rec = { ...rec, detailsFetched: false };
            if (!rec.name || rec.name === 'Unknown') {
                const title = body.match(/<title[^>]*>([^<|]+)/i)?.[1]?.trim();
                if (title) rec.name = title.replace(/\s*-\s*Hotfrog.*$/i, '').trim() || rec.name;
            }
            if (!rec.name || rec.name === 'Unknown') {
                ctx.log.warning(LogMessages.scrapeNoName);
                continue;
            }
            const slot = state.claimSlot(rec.businessId || rec.profileUrl);
            if (slot !== 'push') continue;
            await ctx.pushData(rec as DatasetRecord);
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed);
        }
    }
}

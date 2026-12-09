/**
 * Scrape by URL — ported from the proven LeadzKit implementation.
 * Accepts profile URLs; lead details are applied when enabled.
 */
import type { DatasetRecord, NormalizedInput, ProRecord } from '../types.js';
import type { HaClient } from '../utils/haClient.js';
import { RunState } from '../utils/runState.js';
import { absoluteUrl, extractProId } from '../utils/slugs.js';
import { mergePro, mergeWebsiteDiscovery, parseProfilePage } from '../utils/parse.js';
import { discoverWebsiteAndContacts } from '../utils/websiteDiscovery.js';
import type { FeatureContext } from './search.js';

export async function runScrapeByUrlFeature(
    input: NormalizedInput,
    client: HaClient,
    ctx: FeatureContext,
): Promise<void> {
    const urls = input.scrapeUrls.filter(Boolean);
    if (!urls.length) {
        ctx.log.warning('No URLs provided.');
        return;
    }

    const state = new RunState(input.maxItems);

    for (const raw of urls) {
        if (!ctx.state.canContinue() || !state.canContinue()) break;
        const profileUrl = absoluteUrl(raw.trim());
        if (!/angi\.com|homeadvisor\.com/i.test(profileUrl)) {
            ctx.log.warning('Skipping a URL that is not a supported profile link.');
            continue;
        }

        try {
            const { body, status } = await client.fetchHtml(profileUrl);
            if (status !== 200) {
                ctx.log.warning('A profile page is unavailable right now.');
                continue;
            }
            const base: ProRecord = {
                type: 'pro',
                featureType: 'scrape_by_url',
                platform: 'homeadvisor',
                name: 'Unknown',
                profileUrl,
                leadDetails: false,
                scrapedAt: new Date().toISOString(),
                proId: extractProId(profileUrl),
            };
            let rec = mergePro(base, parseProfilePage(body, base));
            if (!rec.name || rec.name === 'Unknown') {
                const title = body.match(/<title[^>]*>([^<|]+)/i)?.[1]?.replace(/Reviews.*/i, '').trim();
                if (title) rec.name = title;
            }
            if (!rec.name || rec.name === 'Unknown') {
                ctx.log.warning('Could not read a business name from one profile.');
                continue;
            }

            if (input.enableLeadDetails && (!rec.website || !rec.phone)) {
                try {
                    const found = await discoverWebsiteAndContacts(client, {
                        name: rec.name,
                        city: rec.city || rec.location?.split(',')[0]?.trim(),
                        state: rec.state,
                        category: rec.category || rec.searchCategory,
                        phoneHint: rec.phone,
                        websiteHint: rec.website,
                    });
                    if (found.website || found.emails.length || found.phones.length) {
                        rec = mergeWebsiteDiscovery(rec, found);
                    }
                } catch {
                    // Best-effort — the record is still exported.
                }
            }

            const dedupe = rec.proId || rec.profileUrl;
            const slot = state.claimSlot(dedupe);
            if (slot !== 'push') continue;
            await ctx.pushData(rec as DatasetRecord);
        } catch {
            ctx.log.warning('A profile could not be read right now.');
        }
    }
}

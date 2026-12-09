/**
 * Scrape By URL — collect specific published business profiles and enrich them
 * exactly like a search result.
 */
import type { DatasetRecord, NormalizedInput, TradeRecord } from '../types.js';
import type { CheckatradeClient } from '../utils/checkatradeClient.js';
import { RunState } from '../utils/runState.js';
import { extractMemberId, toProfileUrl } from '../utils/slugs.js';
import { mergeTrade, parseProfilePage } from '../utils/parse.js';
import { applyContactDiscovery, buildBaseRecord } from '../utils/mapping.js';
import { discoverWebsiteAndContacts } from '../utils/websiteDiscovery.js';
import type { FeatureContext } from './search.js';

export async function runScrapeByUrlFeature(
    input: NormalizedInput,
    client: CheckatradeClient,
    ctx: FeatureContext,
): Promise<void> {
    const urls = input.scrapeUrls.filter(Boolean);
    if (!urls.length) {
        ctx.log.warning('No profile links provided.');
        return;
    }

    const state = new RunState(input.maxItems);

    for (const raw of urls) {
        if (!ctx.state.canContinue() || !state.canContinue()) break;

        const profileAddress = toProfileUrl(raw.trim());
        if (!profileAddress) {
            ctx.log.warning('Skipping a link that is not a Checkatrade business profile.');
            continue;
        }

        const memberId = extractMemberId(profileAddress);
        if (!memberId) continue;

        try {
            const { body, status } = await client.fetchHtml(profileAddress);
            if (status !== 200 || body.length < 5_000) {
                ctx.log.warning('A profile could not be read right now.');
                continue;
            }

            let record: TradeRecord = buildBaseRecord(memberId, 'scrape_by_url');
            record = mergeTrade(record, parseProfilePage(body, record, { maxReviews: input.maxReviewsPerProfile }));

            if (!record.name) {
                ctx.log.warning('Could not read a business name from one profile.');
                continue;
            }

            if (input.enableContactDiscovery) {
                try {
                    const found = await discoverWebsiteAndContacts(client, {
                        name: record.name,
                        town: record.town || record.location,
                        category: record.primaryCategory,
                        phoneHint: record.phone,
                        websiteHint: record.website,
                    });
                    if (found.website || found.emails.length || found.phones.length) {
                        record = applyContactDiscovery(record, found, record.phone);
                    }
                } catch {
                    // Best-effort — the row is still exported.
                }
            }

            const slot = state.claimSlot(record.memberId || record.profileUrl);
            if (slot !== 'push') continue;
            await ctx.pushData(record as DatasetRecord);
        } catch {
            ctx.log.warning('A profile could not be read right now.');
        }
    }
}

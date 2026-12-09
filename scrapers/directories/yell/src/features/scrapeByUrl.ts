/**
 * Scrape By URL — collect specific published business listings and enrich them
 * exactly like a search result.
 */
import type { BusinessRecord, DatasetRecord, NormalizedInput } from '../types.js';
import type { YellClient } from '../utils/yellClient.js';
import { RunState } from '../utils/runState.js';
import { listingPath, toProfileUrl } from '../utils/slugs.js';
import { mergeBusiness, parseBusinessPage } from '../utils/parse.js';
import { applyContactDiscovery, buildBaseRecord } from '../utils/mapping.js';
import { discoverWebsiteAndContacts } from '../utils/websiteDiscovery.js';
import { discoverEmailsFromWebsite } from '../utils/emailDiscovery.js';
import { FailureMessages } from '../utils/safeLog.js';
import type { FeatureContext } from './search.js';

export async function runScrapeByUrlFeature(
    input: NormalizedInput,
    client: YellClient,
    ctx: FeatureContext,
): Promise<void> {
    const urls = input.scrapeUrls.filter(Boolean);
    if (!urls.length) {
        ctx.log.warning('No listing links provided.');
        return;
    }

    const state = new RunState(input.maxItems);

    for (const raw of urls) {
        if (!ctx.state.canContinue() || !state.canContinue()) break;

        const profileAddress = toProfileUrl(raw.trim());
        if (!profileAddress) {
            ctx.log.warning('Skipping a link that is not a Yell business listing.');
            continue;
        }

        const path = listingPath(profileAddress);
        if (!path) continue;

        try {
            const { body, status } = await client.fetchHtml(profileAddress);
            if (status !== 200 || body.length < 3_000) {
                ctx.log.warning(FailureMessages.details);
                continue;
            }

            let record: BusinessRecord = buildBaseRecord(path, 'scrape_by_url');
            record = mergeBusiness(record, parseBusinessPage(body, record, { maxReviews: input.maxReviewsPerBusiness }));

            if (!record.name) {
                ctx.log.warning('Could not read a business name from one listing.');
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

            if (input.fetchEmails && record.website) {
                try {
                    record = await discoverEmailsFromWebsite(client, record);
                } catch {
                    // Email discovery is best-effort — the row is still exported.
                }
            }

            const slot = state.claimSlot(record.businessId || record.profileUrl);
            if (slot !== 'push') continue;
            await ctx.pushData(record as DatasetRecord);
        } catch {
            ctx.log.warning(FailureMessages.details);
        }
    }
}

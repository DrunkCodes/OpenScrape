/**
 * Scrape By URL — collect specific published business pages and enrich them
 * exactly like a search result.
 */
import type { BusinessRecord, DatasetRecord, NormalizedInput } from '../types.js';
import type { ThomsonLocalClient } from '../utils/thomsonlocalClient.js';
import { extractBusinessId, toProfileUrl } from '../utils/slugs.js';
import { mergeBusiness, parseBusinessPage } from '../utils/parse.js';
import { buildBaseRecord } from '../utils/mapping.js';
import { discoverEmailsFromWebsite } from '../utils/emailDiscovery.js';
import { FailureMessages } from '../utils/safeLog.js';
import type { FeatureContext } from './search.js';

export async function runScrapeByUrlFeature(
    input: NormalizedInput,
    client: ThomsonLocalClient,
    ctx: FeatureContext,
): Promise<void> {
    const urls = input.scrapeUrls.filter(Boolean);
    if (!urls.length) {
        ctx.log.warning('No listing links provided.');
        return;
    }

    for (const raw of urls) {
        if (!ctx.state.canContinue()) break;

        const profileAddress = toProfileUrl(raw.trim());
        if (!profileAddress) {
            ctx.log.warning('Skipping a link that is not a Thomson Local business page.');
            continue;
        }

        try {
            const { body, status } = await client.fetchHtml(profileAddress);
            if (status !== 200 || body.length < 3_000) {
                ctx.log.warning(FailureMessages.details);
                continue;
            }

            let record: BusinessRecord = buildBaseRecord(profileAddress, 'scrape_by_url');
            record.businessId = extractBusinessId(profileAddress);
            record = mergeBusiness(record, parseBusinessPage(body, record, { maxReviews: input.maxReviewsPerBusiness }));

            if (!record.name) {
                ctx.log.warning('Could not read a business name from one listing.');
                continue;
            }

            if (input.enableContactDiscovery) {
                record = { ...record, contactDiscovery: true };
            }

            if (input.fetchEmails && record.website) {
                try {
                    record = await discoverEmailsFromWebsite(client, record);
                } catch {
                    // Email discovery is best-effort — the row is still exported.
                }
            }

            const ok = await ctx.pushData(record as DatasetRecord);
            if (!ok) break;
        } catch {
            ctx.log.warning(FailureMessages.details);
        }
    }
}

/**
 * Scrape any directory URL — the record type (lawyer vs firm) is detected
 * automatically from the URL shape and page content.
 */
import type { FindLawClient } from '../utils/findlawClient.js';
import type { DatasetRecord, NormalizedInput, RunContext } from '../types.js';
import { parseLawyerProfile } from './lawyerProfile.js';
import { parseFirmProfile } from './firmProfile.js';
import type { RunState } from '../utils/runState.js';
import { mapWithConcurrency, LEAD_DETAIL_CONCURRENCY } from '../utils/concurrency.js';

export async function runScrapeByUrlFeature(
    input: NormalizedInput,
    client: FindLawClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = input.scrapeUrls;

    if (!urls.length) {
        ctx.log.warning('Scrape by URL: no URLs specified — skipping.');
        return;
    }

    ctx.log.info(`Scrape by URL: collecting ${urls.length} URL(s), up to ${LEAD_DETAIL_CONCURRENCY} in parallel`);

    await mapWithConcurrency(urls, LEAD_DETAIL_CONCURRENCY, async (url) => {
        if (!state.canContinue()) return;

        try {
            const $ = await client.fetchCheerio(url, { expect: 'FindLaw' });

            let record: DatasetRecord;

            if (url.includes('/lawyer/firm/')) {
                record = parseFirmProfile($, url);
            } else if (url.includes('/lawyer/attorney/')) {
                record = parseLawyerProfile($, url);
            } else {
                // Default: try lawyer first, then firm
                const lawyerRecord = parseLawyerProfile($, url);
                record = lawyerRecord.name ? lawyerRecord : parseFirmProfile($, url);
            }

            const anyRecord = record as { name?: string | null; url?: string | null };
            if (anyRecord.name || anyRecord.url) {
                const dedupeKey = anyRecord.url ?? anyRecord.name ?? undefined;
                await ctx.pushData(record, dedupeKey);
                ctx.log.info(`Scrape by URL: collected — ${anyRecord.name ?? 'unknown'}`);
            } else {
                ctx.log.warning('Scrape by URL: a page could not be read — skipping.');
            }
        } catch {
            ctx.log.error('Scrape by URL: a page could not be fetched — skipping.');
        }
    });
}

/**
 * Scrape By URL — collect specific published company profiles and enrich them
 * exactly like a search result.
 *
 * Speed: links are fetched in parallel chunks (one chunk per concurrency slot
 * round) while rows are still pushed in input order.
 */
import type { CompanyRecord, NormalizedInput } from '../types.js';
import { RunState } from '../utils/runState.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { buildBaseCompany, mergeCompany } from '../utils/mapping.js';
import { companyDetailPatch, companyUnitFromPage, getPageProps } from '../utils/parse.js';
import { profileUrl, toDomain } from '../utils/slugs.js';
import type { TrustpilotClient } from '../utils/trustpilotClient.js';
import type { FeatureContext } from './types.js';

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: TrustpilotClient,
    ctx: FeatureContext,
): Promise<void> {
    const urls = input.scrapeUrls.filter(Boolean);
    if (!urls.length) {
        ctx.log.warning('No company links provided.');
        return;
    }

    const state = new RunState(input.maxItems);
    const chunkSize = Math.max(1, Math.min(input.concurrency, urls.length));

    for (let start = 0; start < urls.length; start += chunkSize) {
        if (!ctx.state.canContinue() || !state.canContinue()) break;

        const chunk = urls.slice(start, start + chunkSize);
        const records = await mapWithConcurrency(chunk, chunkSize, async (raw): Promise<CompanyRecord | null> => {
            const domain = toDomain(raw.trim());
            if (!domain) {
                ctx.log.warning('Skipping a link that is not a Trustpilot company profile.');
                return null;
            }

            const url = profileUrl(domain);
            try {
                const { body } = await client.fetchHtml(url);
                const pageProps = getPageProps(body);
                const unit = pageProps ? companyUnitFromPage(pageProps) : null;
                if (!unit) {
                    ctx.log.warning('A company profile could not be read right now.');
                    return null;
                }

                let record = buildBaseCompany(domain, { taskLabel: 'Custom URL' });
                record = mergeCompany(record, companyDetailPatch(unit));
                if (!record.name) {
                    ctx.log.warning('Could not read a company name from one profile.');
                    return null;
                }
                return record;
            } catch {
                ctx.log.warning('A company profile could not be read right now.');
                return null;
            }
        });

        for (const record of records) {
            if (!record) continue;
            if (!ctx.state.canContinue() || !state.canContinue()) break;
            const slot = state.claimSlot(record.companyId || record.domain || '');
            if (slot !== 'push') continue;
            await ctx.pushData(record);
        }
    }
}

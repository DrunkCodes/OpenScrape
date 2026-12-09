/**
 * Scrape By URL — accepts a supplier results link (one row per company shown on
 * that page) or a company link (one complete record).
 */
import type { NormalizedInput, RunContext } from '../types.js';
import type { EuropagesClient } from '../utils/europagesClient.js';
import { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { readCompanyPage, readResultPage } from '../utils/parse.js';
import { applyWebsiteContacts, buildUrlScrapeRecord } from '../utils/mapping.js';
import { loadWebsiteContacts } from '../utils/profileLoader.js';
import { classifyEuropagesUrl, companyIdentityMatches, extractCompanyId } from '../utils/slugs.js';

export async function runScrapeByUrlFeature(
    input: NormalizedInput,
    client: EuropagesClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls.filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeMissing('—'));
        return;
    }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    for (const raw of urls) {
        if (!(await state.canContinue(maxItems))) return;
        const url = raw.trim();
        const kind = classifyEuropagesUrl(url);
        if (!kind) {
            ctx.log.warning(LogMessages.scrapeInvalid(url));
            continue;
        }

        try {
            const res = await client.fetchHtml(url);
            if (!res.ok || !res.body) {
                ctx.log.warning(LogMessages.scrapeFailed(url));
                continue;
            }
            const finalUrl = res.finalUrl || url;

            if (kind === 'company') {
                const profile = readCompanyPage(res.body, finalUrl);
                // A link that no longer exists can still answer with a fallback
                // page for a different company — that is not this URL's data.
                if (profile.name === 'Unknown' || !companyIdentityMatches(url, profile.resolvedUrl)) {
                    ctx.log.warning(LogMessages.scrapeMissing(url));
                    continue;
                }
                const record = buildUrlScrapeRecord(finalUrl, 'company', profile, input.maxProductsPerCompany);
                if (input.enableLeadDetails && record.website && record.emails.length === 0) {
                    applyWebsiteContacts(record, await loadWebsiteContacts(client, record.website));
                }
                const identity = extractCompanyId(finalUrl) ?? finalUrl;
                if (!(await ctx.pushData(record, `url:${identity}`))) return;
                continue;
            }

            const { companies } = readResultPage(res.body);
            if (!companies.length) {
                ctx.log.warning(LogMessages.scrapeMissing(url));
                continue;
            }

            for (const card of companies) {
                if (!(await state.canContinue(maxItems))) return;
                const record = buildUrlScrapeRecord(finalUrl, 'search', card, input.maxProductsPerCompany);
                const identity = card.companyId ?? card.companyUrl ?? card.name;
                if (!(await ctx.pushData(record, `url:search:${identity}`))) return;
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(url));
        }
    }

    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}

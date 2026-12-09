/**
 * Scrape By URL — structured rows for the links the user pastes: company pages,
 * person pages, and ownership records. The kind of link is detected from the
 * link itself, so one list can mix all three.
 */

import type { ActorInput, RunContext } from '../types.js';
import type { OpenCorporatesClient } from '../utils/openCorporatesClient.js';
import { companyRefFromInput, mapUrlScrape, officerIdFromInput, statementIdFromInput } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runScrapeByUrl(
    input: ActorInput,
    client: OpenCorporatesClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = (input.scrapeUrls ?? []).map((value) => value.trim()).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeSkip);
        return;
    }

    const startingTotal = await state.getTotalPushed();
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl) => {
        if (!(await state.canContinue(maxItems))) return;

        try {
            // Ownership record link
            const statementId = statementIdFromInput(rawUrl);
            if (statementId) {
                const detail = await client.getStatementDetail(statementId);
                const record = mapUrlScrape({ pageType: 'ownership', url: rawUrl, detail });
                if (!(await ctx.pushData(record, `url:ownership:${statementId}`))) return;
                return;
            }

            // Person link
            const officerId = officerIdFromInput(rawUrl);
            if (officerId) {
                const officer = await client.getOfficerPage(rawUrl);
                const record = mapUrlScrape({ pageType: 'officer', url: rawUrl, officer });
                if (!(await ctx.pushData(record, `url:officer:${officerId}`))) return;
                return;
            }

            // Company page link
            const ref = companyRefFromInput(rawUrl);
            if (ref) {
                const profile = await client.getCompanyProfile(ref.jurisdictionCode, ref.companyNumber);
                const record = mapUrlScrape({ pageType: 'company', url: rawUrl, company: profile });
                const key = `url:company:${ref.jurisdictionCode}/${ref.companyNumber}`;
                if (!(await ctx.pushData(record, key))) return;
                return;
            }

            ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
        }
    });

    ctx.log.info(LogMessages.scrapeDone((await state.getTotalPushed()) - startingTotal));
}

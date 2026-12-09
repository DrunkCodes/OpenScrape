/**
 * Scrape By URL — structured company rows for company links the user pastes.
 */

import type { ActorInput, RunContext } from '../types.js';
import type { CompaniesHouseClient } from '../utils/companiesHouseClient.js';
import { companyNumberFromInput, mapUrlScrape } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runScrapeByUrl(
    input: ActorInput,
    client: CompaniesHouseClient,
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

        const companyNumber = companyNumberFromInput(rawUrl);
        if (!companyNumber) {
            ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
            return;
        }

        try {
            const profile = await client.getCompanyProfile(companyNumber);
            const record = mapUrlScrape(profile, rawUrl);
            const ok = await ctx.pushData(record, `url:${companyNumber}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
        }
    });

    ctx.log.info(LogMessages.scrapeDone((await state.getTotalPushed()) - startingTotal));
}

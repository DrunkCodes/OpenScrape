import type { ActorInput, RunContext } from '../types.js';
import type { EfinancialcareersClient } from '../utils/efinancialcareersClient.js';
import {
    extractJobIdFromUrl,
    hasJobCards,
    mapCardsToUrlScrape,
    mapDetailToUrlScrape,
    parseJobDetail,
    parseSearchCards,
} from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const LIST_PAGES = 3;

export async function runScrapeByUrl(
    input: ActorInput,
    client: EfinancialcareersClient,
    host: string,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls ?? [];
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeSkip);
        return;
    }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl) => {
        if (!(await state.canContinue(maxItems))) return;
        const url = rawUrl.trim();
        try {
            const jobId = extractJobIdFromUrl(url);

            if (jobId) {
                const html = await client.fetchAbsoluteUrl(url);
                const detail = html ? parseJobDetail(html, host, url) : null;
                if (!detail) {
                    ctx.log.warning(LogMessages.scrapeMissing(url));
                    return;
                }
                const ok = await ctx.pushData(
                    mapDetailToUrlScrape(detail, url, 'job'),
                    `url:${url}`,
                );
                if (!ok) return;
                return;
            }

            // Shared search-results document: collect the first pages of cards.
            const first = await client.fetchAbsoluteUrl(url);
            if (!first) {
                ctx.log.warning(LogMessages.scrapeMissing(url));
                return;
            }
            if (!hasJobCards(first)) {
                const detail = parseJobDetail(first, host, url);
                if (!detail) {
                    ctx.log.warning(LogMessages.scrapeMissing(url));
                    return;
                }
                const ok = await ctx.pushData(mapDetailToUrlScrape(detail, url, 'job'), `url:${url}`);
                if (!ok) return;
                return;
            }
            for (let page = 1; page <= LIST_PAGES; page += 1) {
                if (!(await state.canContinue(maxItems))) return;
                const html = page === 1 ? first : await client.fetchAbsoluteUrl(
                    url.includes('?') ? `${url}&page=${page}` : `${url}?page=${page}`,
                );
                if (!html) break;
                const cards = parseSearchCards(html, host);
                if (!cards.length) break;
                for (const rec of mapCardsToUrlScrape(cards, url)) {
                    if (!(await state.canContinue(maxItems))) return;
                    const ok = await ctx.pushData(rec, `url:${url}:${rec.job_id ?? rec.title}`);
                    if (!ok) return;
                }
                if (cards.length < 20) break;
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(url));
        }
    });
    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}

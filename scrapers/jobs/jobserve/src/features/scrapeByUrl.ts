import type { ActorInput, RunContext } from '../types.js';
import type { JobserveClient } from '../utils/jobserveClient.js';
import {
    extractJobIdFromUrl,
    extractShidFromUrl,
    mapCardsToUrlScrape,
    mapDetailToUrlScrape,
    parseJobDetail,
    parseSearchCards,
} from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const JOB_ID_PAGES = 3;

export async function runScrapeByUrl(
    input: ActorInput,
    client: JobserveClient,
    market: string,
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
            const shid = extractShidFromUrl(url);
            const jobId = extractJobIdFromUrl(url);

            if (shid && !jobId) {
                // Shared search-results page: collect the first pages of cards.
                for (let page = 1; page <= JOB_ID_PAGES; page += 1) {
                    if (!(await state.canContinue(maxItems))) return;
                    const html = page === 1
                        ? await client.fetchAbsoluteUrl(url)
                        : await client.fetchResultsPage(shid, page);
                    if (!html) break;
                    const cards = parseSearchCards(html, market);
                    if (!cards.length) break;
                    for (const rec of mapCardsToUrlScrape(cards, url, market)) {
                        if (!(await state.canContinue(maxItems))) return;
                        const ok = await ctx.pushData(rec, `url:${url}:${rec.job_id ?? rec.title}`);
                        if (!ok) return;
                    }
                    if (cards.length < 20) break;
                }
                return;
            }

            if (jobId) {
                const html = await client.fetchJobDetailPage(url);
                const detail = html ? parseJobDetail(html, market, url) : null;
                if (!detail) {
                    const resolved = await client.fetchJobDetailById(jobId);
                    const retry = resolved ? parseJobDetail(resolved.html, market, resolved.url) : null;
                    if (!retry) {
                        ctx.log.warning(LogMessages.scrapeMissing(url));
                        return;
                    }
                    const okRetry = await ctx.pushData(
                        mapDetailToUrlScrape(retry, resolved?.url ?? url, 'job'),
                        `url:${url}`,
                    );
                    if (!okRetry) return;
                    return;
                }
                const ok = await ctx.pushData(
                    mapDetailToUrlScrape(detail, url, 'job'),
                    `url:${url}`,
                );
                if (!ok) return;
                return;
            }

            // Unknown shape: fetch and auto-detect cards vs detail.
            const html = await client.fetchAbsoluteUrl(url);
            if (!html) {
                ctx.log.warning(LogMessages.scrapeMissing(url));
                return;
            }
            const detail = parseJobDetail(html, market, url);
            if (detail) {
                const ok = await ctx.pushData(mapDetailToUrlScrape(detail, url, 'job'), `url:${url}`);
                if (!ok) return;
                return;
            }
            const cards = parseSearchCards(html, market);
            if (!cards.length) {
                ctx.log.warning(LogMessages.scrapeMissing(url));
                return;
            }
            for (const rec of mapCardsToUrlScrape(cards, url, market)) {
                if (!(await state.canContinue(maxItems))) return;
                const ok = await ctx.pushData(rec, `url:${url}:${rec.job_id ?? rec.title}`);
                if (!ok) return;
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(url));
        }
    });
    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}

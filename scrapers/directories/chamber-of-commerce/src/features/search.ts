/**
 * Search — keyword + location resolved to a catalog page, then read page by
 * page. Every discovered business is pushed (enrich in place, never filter),
 * streaming to the dataset, so memory stays flat on long runs.
 */
import type { BusinessRecord, NormalizedInput, RunContext } from '../types.js';
import { ChamberClient, type ResolvedListing } from '../utils/chamberofcommerceClient.js';
import { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { parseCards } from '../utils/parse.js';
import { buildSearchRecord } from '../utils/mapping.js';
import { jitterPause } from '../utils/concurrency.js';
import { enrichRecords } from './enrich.js';

const BUSINESSES_PER_PAGE = 50;

export async function runSearchFeature(
    input: NormalizedInput,
    client: ChamberClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const enrich = input.enableLeadDetails;
    const concurrency = Math.max(1, Math.min(input.concurrency, 8));

    for (const task of input.searchTasks) {
        if (!(await state.canContinue(maxItems))) return;
        if (task.taskIndex > 0) await jitterPause();

        ctx.log.info(LogMessages.searchStart(task.keyword, task.location, task.maxResults));

        let listing: ResolvedListing | null = null;
        try {
            listing = await client.resolveListing(task.keyword, task.location);
        } catch {
            listing = null;
        }
        if (!listing) {
            ctx.log.warning(LogMessages.searchUnresolved(task.keyword, task.location));
            continue;
        }
        if (listing.match === 'city') {
            ctx.log.warning(LogMessages.searchCityWide(listing.city.name));
        } else if (listing.category) {
            ctx.log.info(LogMessages.searchCategory(listing.category));
        }

        let collected = 0;
        let page = 1;
        const pageCap = input.maxPagesPerTask > 0 ? input.maxPagesPerTask : Number.POSITIVE_INFINITY;
        // The resolver may already hold page 1 — never read the same page twice.
        let carriedBody: string | null = listing.firstPageBody;
        // The session was warmed in the background; the first page waits for it.
        await client.warmUp();

        while (collected < task.maxResults && page <= pageCap && (await state.canContinue(maxItems))) {
            const pageUrl = client.pageUrl(listing.url, page);
            const res = carriedBody
                ? { ok: true, status: 200, body: carriedBody, finalUrl: pageUrl, transient: false }
                : await client.fetchHtml(pageUrl);
            carriedBody = null;
            if (!res.ok) {
                if (res.transient) ctx.log.warning(LogMessages.detailsFailed(pageUrl));
                else ctx.log.warning(LogMessages.searchNoMore(page));
                break;
            }

            const cards = parseCards(res.body);
            if (!cards.length) {
                ctx.log.warning(page === 1 ? LogMessages.searchNoData(task.keyword, task.location) : LogMessages.searchNoMore(page));
                break;
            }

            // Rows for this page first, deduped and capped before any enrichment.
            const pending: Array<{ record: BusinessRecord; dedupeKey: string }> = [];
            for (const card of cards) {
                if (collected >= task.maxResults) break;
                if (!(await state.canContinue(maxItems))) break;

                const dedupeKey = `business:${card.listingId ?? card.profileUrl ?? card.name}`;
                // Already exported by an earlier page: skip it — including its enrichment.
                if (await state.isDuplicate(dedupeKey)) continue;

                collected += 1;
                pending.push({
                    record: buildSearchRecord(
                        card,
                        {
                            keyword: task.keyword,
                            location: task.location,
                            category: listing.category,
                            taskIndex: task.taskIndex,
                            taskLabel: task.label,
                        },
                        collected,
                    ),
                    dedupeKey,
                });
            }

            if (enrich && pending.length) {
                await enrichRecords(pending, client, ctx, state, maxItems, concurrency);
            }

            for (const { record, dedupeKey } of pending) {
                if (!(await state.canContinue(maxItems))) return;
                const pushed = await ctx.pushData(record, dedupeKey);
                if (!pushed) return;
            }

            ctx.log.info(LogMessages.searchPage(page, cards.length));
            if (cards.length < BUSINESSES_PER_PAGE) break;
            page += 1;
            await jitterPause(150, 400);
        }

        ctx.log.info(LogMessages.searchDone(collected));
    }
}



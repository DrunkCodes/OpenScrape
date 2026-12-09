import type { ActorInput, BusinessRecord, RunContext } from '../types.js';
import type { YellowPagesClient } from '../utils/yellowpagesClient.js';
import { mergeBusinessDetails, toBusinessRecord, type ParsedBusiness } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, SEARCH_CONCURRENCY, jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { enrichWithLeadDetails } from './leadDetails.js';

/** Never walk more than this many result pages per term + location. */
const MAX_PAGES_PER_TASK = 20;

export async function runBusinessSearch(
    input: ActorInput,
    client: YellowPagesClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const terms = (input.searchTerms ?? []).map((t) => t.trim()).filter(Boolean);
    const locations = (input.searchLocations ?? []).map((l) => l.trim()).filter(Boolean);

    if (!terms.length) {
        ctx.log.warning(LogMessages.searchSkipNoTerms);
        return;
    }
    if (!locations.length) {
        ctx.log.warning(LogMessages.searchSkipNoLocations);
        return;
    }

    const amount = Math.min(Math.max(input.searchMaxResults ?? 10, 1), 200);
    const fetchDetails = input.searchFetchFullDetails === true;
    const enrichLead = input.enrichLeadDetails === true;
    const buffered = fetchDetails || enrichLead;
    const before = await state.getTotalPushed();

    ctx.log.info(`Business Search: ${terms.length} term(s) × ${locations.length} location(s), up to ${amount} each`);

    const tasks = terms.flatMap((term) => locations.map((location) => ({ term, location })));

    await mapWithConcurrency(tasks, SEARCH_CONCURRENCY, async (task, taskIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (taskIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(task.term, task.location, amount));

        let page = 1;
        let collected = 0;

        while (collected < amount && page <= MAX_PAGES_PER_TASK && (await state.canContinue(maxItems))) {
            const result = await client.searchBusinesses(task.term, task.location, page, {
                includeSponsored: input.searchIncludeSponsored === true,
            });

            if (result.blocked || result.failed) {
                ctx.log.warning(LogMessages.searchBlocked(task.term, task.location));
                break;
            }
            if (!result.businesses.length) {
                ctx.log.info(LogMessages.searchNoMore(task.term, page));
                break;
            }

            ctx.log.info(LogMessages.searchPage(task.term, page, result.businesses.length, result.totalCount));

            const pending: BusinessRecord[] = [];
            for (const business of result.businesses) {
                if (collected >= amount) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;

                const base = toBusinessRecord(business, {
                    featureType: 'business_search',
                    position: collected,
                    searchTerm: task.term,
                    searchLocation: task.location,
                    page,
                });

                if (!buffered) {
                    // Stream immediately: one row per discovered business, no buffering.
                    const ok = await ctx.pushData(base, `search:${base.business_id ?? base.url}`);
                    if (!ok) return;
                } else {
                    pending.push(base);
                }
            }

            if (buffered && pending.length && (await state.canContinue(maxItems))) {
                await enrichPending(pending, client, ctx, input, fetchDetails, enrichLead);
            }

            if (!result.hasMore || collected >= amount) break;
            page += 1;
            await jitterPause();
        }
    });

    ctx.log.info(LogMessages.searchDone((await state.getTotalPushed()) - before));
}

/**
 * Enrich a page's worth of rows in place, then stream each one.
 * Full details merge first (directory fields), then lead details
 * (public website contact data) — still exactly one row per business.
 */
async function enrichPending(
    pending: BusinessRecord[],
    client: YellowPagesClient,
    ctx: RunContext,
    input: ActorInput,
    fetchDetails: boolean,
    enrichLead: boolean,
): Promise<void> {
    if (fetchDetails) ctx.log.info(LogMessages.enrichStart(pending.length));

    await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
        let record = base;

        if (fetchDetails) {
            const target = record.business_name ?? record.url;
            try {
                const outcome = await client.getBusinessDetail(record.url);
                if (outcome.business) {
                    record = mergeBusinessDetails(record, outcome.business as ParsedBusiness);
                } else {
                    ctx.log.warning(LogMessages.enrichFailed(target));
                }
            } catch {
                ctx.log.warning(LogMessages.enrichFailed(target));
            }
        }

        if (enrichLead) {
            record = await enrichWithLeadDetails(record, client, {
                maxSitePages: input.leadDetailsSiteLookups ?? 3,
            });
        }

        await ctx.pushData(record, `search:${record.business_id ?? record.url}`);
    });

    if (fetchDetails) ctx.log.info(LogMessages.enrichDone(pending.length));
    if (enrichLead) ctx.log.info(LogMessages.leadDone(pending.length));
}

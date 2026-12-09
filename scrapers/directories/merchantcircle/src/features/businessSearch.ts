import type { ActorInput, BusinessSearchRecord, RunContext } from '../types.js';
import type { MerchantCircleClient } from '../utils/merchantcircleClient.js';
import { mapSearchCard, mapBusinessProfile, enrichSearchRow } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runBusinessSearch(
    input: ActorInput,
    client: MerchantCircleClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const tasks = (input.searchTasks ?? [])
        .map((t) => ({ keyword: t.keyword.trim(), location: t.location.trim() }))
        .filter((t) => t.keyword && t.location);

    if (!tasks.length) {
        ctx.log.warning(LogMessages.searchSkipNoTasks);
        return;
    }

    const amount = Math.min(Math.max(input.searchMaxResults ?? 10, 1), 200);
    const fetchDetails = input.searchFetchLeadDetails === true;
    const discoverEmails = input.discoverEmails === true;
    const needsProfiles = fetchDetails || discoverEmails;

    ctx.log.info(`Business Search: ${tasks.length} task(s), up to ${amount} result(s) each`);

    await mapWithConcurrency(tasks, KEYWORD_CONCURRENCY, async (task, taskIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (taskIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(task.keyword, task.location, amount));

        let start = 0;
        const pagesize = 20;
        let collected = 0;
        let page = 0;
        const pending: BusinessSearchRecord[] = [];

        while (collected < amount && (await state.canContinue(maxItems))) {
            page += 1;
            const result = await client.searchBusinesses(task.keyword, task.location, start, pagesize);

            if (!result.cards.length) { ctx.log.info(LogMessages.searchNoMore(page)); break; }
            ctx.log.info(LogMessages.searchPage(page, result.cards.length));

            for (const card of result.cards) {
                if (collected >= amount) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapSearchCard(card, collected);

                if (!needsProfiles) {
                    // Stream immediately: one row per discovered business, no buffering
                    const ok = await ctx.pushData(record, `search:${record.business_id ?? record.business_url}`);
                    if (!ok) return;
                } else {
                    pending.push(record);
                }
            }
            if (!result.moreAvailable) break;
            start += pagesize;
            await jitterPause();
        }

        if (needsProfiles && pending.length && (await state.canContinue(maxItems))) {
            if (fetchDetails) ctx.log.info(LogMessages.enrichStart(pending.length));
            let enriched = 0;
            await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                try {
                    const profile = await client.getBusinessProfile(base.business_url);
                    let row: BusinessSearchRecord = base;
                    if (profile) {
                        const detail = mapBusinessProfile(profile);
                        // Enrich the SAME search row — no duplicates, nothing filtered out
                        row = fetchDetails
                            ? enrichSearchRow(base, detail)
                            : { ...base, website: detail.website ?? base.website };
                        if (fetchDetails) enriched += 1;
                    }
                    if (discoverEmails && !row.email && row.website) {
                        const found = await client.discoverEmailFromWebsite(row.website);
                        if (found) row = { ...row, email: found };
                    }
                    await ctx.pushData(row, `search:${base.business_id ?? base.business_url}`);
                } catch {
                    ctx.log.warning(LogMessages.enrichFailed(base.business_id ?? base.business_name ?? 'unknown'));
                    await ctx.pushData(base, `search:${base.business_id ?? base.business_url}`);
                }
            });
            if (fetchDetails) ctx.log.info(LogMessages.enrichDone(enriched));
        }
    });
    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}

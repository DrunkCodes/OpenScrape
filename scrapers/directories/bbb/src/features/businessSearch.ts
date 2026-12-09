import type { BusinessRecord, NormalizedInput, RunContext } from '../types.js';
import type { BbbClient } from '../utils/bbbClient.js';
import type { BbbBrowser } from '../utils/bbbBrowser.js';
import { mapSearchResult, mergeProfileIntoSearch } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { attachWebsiteEmails, fetchMappedProfiles } from '../utils/enrich.js';

export async function runBusinessSearch(
    input: NormalizedInput,
    client: BbbClient,
    browser: BbbBrowser,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const tasks = input.searchTasks;
    if (!tasks.length) {
        ctx.log.warning(LogMessages.searchSkipNoTasks);
        return;
    }

    const fetchDetails = input.searchFetchFullDetails;
    const accreditedOnly = input.searchAccreditedOnly;
    const discoverEmails = input.discoverWebsiteEmails;
    ctx.log.info(`Business Search: ${tasks.length} task(s)${accreditedOnly ? ' (accredited only)' : ''}`);

    await mapWithConcurrency(tasks, KEYWORD_CONCURRENCY, async (task, taskIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (taskIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(task.label, task.maxResults));

        let page = 1;
        let collected = 0;
        let totalPages = 1;
        const seenInTask = new Set<string>();

        while (collected < task.maxResults && page <= totalPages && (await state.canContinue(maxItems))) {
            const result = await client.searchBusinesses(task.keyword, task.location, {
                page,
                region: input.region,
                sort: input.searchSort,
            });
            if (!result) {
                ctx.log.info(LogMessages.searchNoMore(page));
                break;
            }
            totalPages = result.totalPages;
            if (!result.results.length) {
                ctx.log.info(LogMessages.searchNoMore(page));
                break;
            }
            ctx.log.info(LogMessages.searchPage(page, result.results.length));

            // Map, filter, dedupe and reserve a dataset slot for every unique
            // business on this page before doing any slow work.
            const batch: BusinessRecord[] = [];
            let stop = false;
            for (const item of result.results) {
                if (collected + batch.length >= task.maxResults) break;

                const position = collected + batch.length + 1;
                const base = mapSearchResult(item, position, {
                    keyword: task.keyword,
                    location: task.location,
                    taskIndex: task.taskIndex,
                    taskLabel: task.label,
                });

                if (accreditedOnly && base.accredited !== true) continue;

                // The directory sometimes repeats a featured listing; count only
                // unique businesses so the requested cap is actually delivered.
                const uniq = base.url || base.businessId || '';
                if (uniq && seenInTask.has(uniq)) continue;
                if (uniq) seenInTask.add(uniq);

                // Profile URLs are unique per location; businessId can repeat for
                // multi-location businesses, so prefer the URL for dedupe.
                const key = `search:${base.url || base.businessId || `${task.taskIndex}:${position}`}`;
                const slot = await ctx.claim(key);
                if (slot === 'stop') {
                    stop = true;
                    break;
                }
                if (slot === 'skip') continue;
                batch.push(base);
            }
            collected += batch.length;

            if (batch.length) {
                if (fetchDetails) {
                    ctx.log.info(LogMessages.enrichStart(batch.length));
                    const profiles = await fetchMappedProfiles(
                        browser,
                        batch.map((rec) => rec.url).filter(Boolean),
                    );
                    let enriched = 0;
                    for (let i = 0; i < batch.length; i += 1) {
                        const base = batch[i];
                        const profile = base.url ? profiles.get(base.url) : undefined;
                        if (profile) {
                            batch[i] = mergeProfileIntoSearch(base, profile);
                            enriched += 1;
                        } else if (base.url) {
                            ctx.log.warning(LogMessages.enrichFailed(base.name ?? 'this business'));
                        }
                    }
                    ctx.log.info(LogMessages.enrichDone(enriched));
                }

                const emailCount = await attachWebsiteEmails(batch, discoverEmails, browser, ctx);
                if (emailCount) ctx.log.info(LogMessages.emailsDiscovered(emailCount));

                for (const record of batch) {
                    const ok = await ctx.write(record);
                    if (!ok) return;
                }
            }

            if (stop) return;

            page += 1;
            if (page <= totalPages) await jitterPause();
        }
    });

    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}

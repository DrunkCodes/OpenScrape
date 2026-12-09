/**
 * Business search feature: keyword + location lookups.
 *
 * Searches are independent, so they run side by side — a multi-market run takes
 * as long as its slowest search rather than the sum of all of them. Results
 * stream to the dataset in small batches so rows appear immediately and RAM
 * stays bounded. Enrichment (when enabled) fills the same row in place — no
 * second row, nothing dropped.
 */

import type {
    BusinessRecord,
    DatasetRecord,
    NormalizedInput,
    NormalizedSearchTask,
    RunContext,
} from '../types.js';
import type { BrownbookClient } from '../utils/brownbookClient.js';
import type { RunState } from '../utils/runState.js';
import { countryCodeFor } from '../utils/urls.js';
import { mapSearchRow } from '../utils/parse.js';
import { enrichAll } from '../utils/enrich.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { LogMessages, safeErrorMessage } from '../utils/actorLog.js';

/** Batch enriched + flushed together: the dataset grows live. */
const STREAM_CHUNK = 5;
/** Rows one directory page carries. */
const PAGE_SIZE = 30;
/** Searches in flight at once. */
const SEARCH_TASK_CONCURRENCY = 3;

export async function runSearchFeature(
    input: NormalizedInput,
    client: BrownbookClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const tasks: NormalizedSearchTask[] =
        input.searchTasks && input.searchTasks.length
            ? input.searchTasks
            : [{ keyword: 'plumber', location: 'New York', country: 'United States' }];

    const enrich = input.enableListingDetails || input.enableLeadDetails;
    const concurrency = Math.max(1, Math.min(input.concurrency ?? 2, 4));

    /** Rows a single search may contribute (its own limit, else the run limit). */
    const taskLimit = (task: NormalizedSearchTask): number =>
        Math.max(1, Math.min(task.maxResults ?? input.maxItems, 50_000));
    const hasOwnLimit = (task: NormalizedSearchTask): boolean =>
        typeof task.maxResults === 'number' && task.maxResults > 0;

    const requested = tasks.reduce((sum, task) => sum + (hasOwnLimit(task) ? taskLimit(task) : 0), 0);
    const unlimited = tasks.filter((task) => !hasOwnLimit(task)).length;
    const parallelism = Math.min(SEARCH_TASK_CONCURRENCY, tasks.length);
    ctx.log.info(
        `Search plan: ${tasks.length} search(es) — ${requested} row(s) requested` +
            (unlimited ? `, ${unlimited} collecting up to ${PAGE_SIZE} per page` : '') +
            `, up to ${parallelism} at a time.`,
    );
    if (requested > input.maxItems && !input.paywallLimited) {
        const message =
            `Your ${tasks.length} searches ask for ${requested} row(s), but this run is limited to ${input.maxItems} — ` +
            `only ${input.maxItems} row(s) will be exported.`;
        ctx.log.warning(message);
        state.addNote(message);
    }

    /** Enrich (when enabled) then push a chunk. Returns false to stop the run. */
    const flush = async (chunk: BusinessRecord[]): Promise<boolean> => {
        if (!chunk.length) return state.canContinue();
        // A duplicate must never cost a detail lookup or a site visit, so claim
        // the row's slot before any money-spending work happens. Stop claiming
        // at the limit but still export what was already claimed.
        const claimed: BusinessRecord[] = [];
        let atLimit = false;
        for (const rec of chunk) {
            if (!state.canContinue()) {
                atLimit = true;
                break;
            }
            const slot = state.claimSlot(rec.profileId || rec.profileUrl);
            if (slot === 'stop') {
                atLimit = true;
                break;
            }
            if (slot === 'dup') continue;
            claimed.push(rec);
        }
        if (!claimed.length) return state.canContinue();

        let ready = claimed;
        if (enrich) {
            if (client.isHardBlocked()) {
                ctx.log.warning('The directory is busy right now — keeping company rows without extra details');
            } else {
                ready = await enrichAll(client, claimed, input, concurrency, (name) =>
                    ctx.log.warning(LogMessages.detailsFailed(name)),
                );
            }
        }

        for (const rec of ready) {
            await ctx.pushData(rec as DatasetRecord, rec.profileId || rec.profileUrl);
        }
        return !atLimit && state.canContinue();
    };

    /** Collect one search. Returns false when the run cap stopped it early. */
    const runOneTask = async (task: NormalizedSearchTask, taskIndex: number): Promise<boolean> => {
        const keyword = (task.keyword || '').trim();
        if (!keyword) {
            ctx.log.warning('Every search task needs a keyword — what to look for, e.g. "plumber".');
            return false;
        }
        const maxResults = taskLimit(task);
        const countryCode = countryCodeFor(task.country);
        const city = (task.location || '').trim();
        const taskLabel = [keyword, city, task.country].filter(Boolean).join(' | ');

        ctx.log.info(
            `Searching: ${keyword}` +
                (city ? ` in ${city}` : '') +
                (task.country ? `, ${task.country}` : '') +
                ` (up to ${maxResults})`,
        );

        const meta = {
            keyword,
            location: city || undefined,
            country: task.country?.trim() || undefined,
            taskIndex,
            taskLabel,
        };
        const seen = new Set<string>();
        let pending: BusinessRecord[] = [];
        let accepted = 0;
        let page = 1;
        let total: number | null = null;

        try {
            for (;;) {
                if (!state.canContinue() || accepted >= maxResults) break;
                const result = await client.fetchSearchPage({ keyword, countryCode, city, page });
                if (page === 1) {
                    total = result.total;
                    if (total !== null) {
                        ctx.log.info(`Search "${taskLabel}": ${total} business(es) match in the directory.`);
                    }
                }
                if (!result.rows.length) {
                    if (page === 1) ctx.log.warning(`No results found for "${taskLabel}"`);
                    break;
                }
                let fresh = 0;
                for (const row of result.rows) {
                    if (accepted >= maxResults) break;
                    const rec = mapSearchRow(row, meta, 'search');
                    if (!rec) continue;
                    const key = rec.profileId || rec.profileUrl;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    pending.push(rec);
                    accepted += 1;
                    fresh += 1;
                }
                ctx.log.info(LogMessages.searchBatch(taskLabel, page, fresh));
                while (pending.length >= STREAM_CHUNK) {
                    const chunk = pending.splice(0, STREAM_CHUNK);
                    if (!(await flush(chunk))) {
                        pending = [];
                        break;
                    }
                }
                if (pending.length && !state.canContinue()) break;
                // Last page when the directory returns fewer rows than a full page.
                if (result.rows.length < PAGE_SIZE) break;
                if (result.pages !== null && page >= result.pages) break;
                page += 1;
            }
        } catch (e) {
            ctx.log.warning(safeErrorMessage(e));
            if (pending.length) await flush(pending);
            return false;
        }

        const keepGoing = pending.length ? await flush(pending) : state.canContinue();
        ctx.log.info(LogMessages.searchComplete(taskLabel, accepted, maxResults));
        return keepGoing;
    };

    let skippedTasks = 0;
    await mapWithConcurrency(tasks, SEARCH_TASK_CONCURRENCY, async (task, index) => {
        if (!state.canContinue()) {
            skippedTasks += 1;
            return;
        }
        await runOneTask(task, index);
    });

    if (skippedTasks) {
        const message = `Run limit of ${input.maxItems} row(s) reached — ${skippedTasks} remaining search(es) skipped.`;
        ctx.log.warning(message);
        state.addNote(message);
    } else if (!state.canContinue() && !input.paywallLimited) {
        state.addNote(`Run limit of ${input.maxItems} row(s) reached — collection stopped there.`);
    }
}

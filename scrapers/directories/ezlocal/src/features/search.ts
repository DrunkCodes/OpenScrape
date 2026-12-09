/**
 * Business search feature: keyword + market lookups.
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
import type { EzlocalClient } from '../utils/ezlocalClient.js';
import { extractTotalCount } from '../utils/ezlocalClient.js';
import type { RunState } from '../utils/runState.js';
import { buildSearchUrl, parseLocation } from '../utils/urls.js';
import { hasNextPage, parseSearchResults } from '../utils/parse.js';
import { enrichAll } from '../utils/enrich.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { finalizeRecord } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { safeErrorMessage } from '../utils/safeLog.js';

/** Batch enriched + flushed together: the dataset grows live. */
const STREAM_CHUNK = 5;
/** Rows served on one results page. */
const PAGE_SIZE = 25;
/** Page fetches per search — bounds cost while covering deep markets. */
const MAX_PAGES_PER_SEARCH = 10;
/** Most one search contributes (10 pages × 25 rows). */
const MAX_RESULTS_PER_SEARCH = PAGE_SIZE * MAX_PAGES_PER_SEARCH;
/** Searches in flight at once. */
const SEARCH_TASK_CONCURRENCY = 3;

export async function runSearchFeature(
    input: NormalizedInput,
    client: EzlocalClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const tasks: NormalizedSearchTask[] =
        input.searchTasks && input.searchTasks.length
            ? input.searchTasks
            : [{ keyword: 'plumber', location: 'New York, NY' }];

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
            (unlimited ? `, ${unlimited} collecting up to ${MAX_RESULTS_PER_SEARCH}` : '') +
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

        for (const raw of ready) {
            const rec = finalizeRecord(raw);
            await ctx.pushData(rec as DatasetRecord, rec.profileId || rec.profileUrl);
        }
        return !atLimit && state.canContinue();
    };

    /** Collect one search. Returns false when the run cap stopped it early. */
    const runOneTask = async (task: NormalizedSearchTask, taskIndex: number): Promise<boolean> => {
        const keyword = (task.keyword || '').trim();
        const maxResults = taskLimit(task);
        const taskLabel = [keyword, task.location].filter(Boolean).join(' | ');

        // ── The market travels as-is: without it the directory answers a picker page ──
        const parsed = parseLocation(task.location);
        if (!keyword || !parsed) {
            ctx.log.warning(LogMessages.locationUnsupported(task.location || taskLabel));
            return false;
        }
        const marketLabel = task.location.trim();
        const wanted = Math.min(maxResults, MAX_RESULTS_PER_SEARCH);
        if (maxResults > MAX_RESULTS_PER_SEARCH) {
            const message =
                `Search "${taskLabel}": this directory returns up to ${MAX_RESULTS_PER_SEARCH} businesses for one search — ` +
                `${MAX_RESULTS_PER_SEARCH} will be collected. Split the search into smaller ones for more depth.`;
            ctx.log.warning(message);
            state.addNote(message);
        }

        ctx.log.info(`Searching: ${keyword} in ${marketLabel} (up to ${wanted})`);

        const meta = { keyword, location: marketLabel, taskIndex, taskLabel };
        const seen = new Set<string>();
        let pending: BusinessRecord[] = [];
        let accepted = 0;

        try {
            let page = 1;
            let announcedTotal: number | null = null;
            while (page <= MAX_PAGES_PER_SEARCH && accepted < wanted && state.canContinue()) {
                const url = buildSearchUrl({ keyword, location: marketLabel, page });
                const { body, status } = await client.fetchHtml(url, { expectResults: true });
                if (status === 404) {
                    if (page === 1) ctx.log.warning(`No results found for "${taskLabel}"`);
                    break;
                }
                if (announcedTotal === null) {
                    announcedTotal = extractTotalCount(body);
                    if (announcedTotal !== null) {
                        ctx.log.info(`Search "${taskLabel}": ${announcedTotal} business(es) match in the directory.`);
                    }
                }

                const rows = parseSearchResults(body, meta);
                let fresh = 0;
                for (const row of rows) {
                    if (accepted >= wanted) break;
                    const key = row.profileId || row.profileUrl;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    pending.push(row);
                    accepted += 1;
                    fresh += 1;
                }
                ctx.log.info(LogMessages.searchBatch(taskLabel, page, rows.length));
                while (pending.length >= STREAM_CHUNK) {
                    const chunk = pending.splice(0, STREAM_CHUNK);
                    if (!(await flush(chunk))) {
                        pending = [];
                        break;
                    }
                }
                if (!state.canContinue() || accepted >= wanted) break;
                if (!rows.length || !fresh || !hasNextPage(body, page)) break;
                page += 1;
            }
            if (page === 1 && !accepted) {
                ctx.log.warning(`No results found for "${taskLabel}"`);
                return false;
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

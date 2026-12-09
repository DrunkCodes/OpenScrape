/**
 * Directory search feature: keyword (nationwide) and category+city searches.
 * Collects results in batches, then enriches + pushes each batch so the
 * rows stream to the dataset live and RAM stays bounded on large jobs.
 *
 * Pagination walks the full result list — batch after batch — until the
 * task's maxResults is reached or the directory runs out of results.
 */

import type {
    BusinessRecord,
    DatasetRecord,
    NormalizedInput,
    NormalizedSearchTask,
    RunContext,
} from '../types.js';
import { GelbeSeitenClient } from '../utils/gelbeSeitenClient.js';
import type { RunState } from '../utils/runState.js';
import { buildSearchUrl } from '../utils/urls.js';
import { parseListingHtml } from '../utils/parse.js';
import { enrichAll } from '../utils/enrich.js';
import { LogMessages, safeErrorMessage } from '../utils/actorLog.js';

/** Batch enrich+flushed together: the directory grows live. */
const STREAM_CHUNK = 5;
/** Safety ceiling per search so a pathological task cannot run forever. */
const MAX_BATCHES_PER_SEARCH = 1000;
/** Directory serves 10 results per batch; page 1 carries up to 50. */
const BATCH_SIZE = 10;

export async function runSearchFeature(
    input: NormalizedInput,
    client: GelbeSeitenClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const tasks: NormalizedSearchTask[] =
        input.searchTasks && input.searchTasks.length
            ? input.searchTasks
            : [{ mode: 'city', term: 'steuerberater', city: 'berlin' }];

    const enrich = input.enableEnrichment === true;
    const concurrency = Math.max(1, Math.min(input.concurrency ?? 2, 4));

    /** Rows a single search may contribute (its own limit, else the run limit). */
    const taskLimit = (task: NormalizedSearchTask): number =>
        Math.max(1, Math.min(task.maxResults ?? input.maxItems, 50_000));
    const hasOwnLimit = (task: NormalizedSearchTask): boolean =>
        typeof task.maxResults === 'number' && task.maxResults > 0;

    // State the plan up front so the dataset is never a surprise.
    const requested = tasks.reduce((sum, task) => sum + (hasOwnLimit(task) ? taskLimit(task) : 0), 0);
    const unlimited = tasks.filter((task) => !hasOwnLimit(task)).length;
    ctx.log.info(
        `Search plan: ${tasks.length} search(es) — ${requested} row(s) requested` +
            (unlimited ? `, ${unlimited} collecting everything available` : '') +
            '.',
    );
    if (requested > input.maxItems) {
        const message =
            `Your ${tasks.length} searches ask for ${requested} row(s), but this run is limited to ${input.maxItems} — ` +
            `only ${input.maxItems} row(s) will be exported and the remaining searches are skipped.`;
        ctx.log.warning(message);
        state.addNote(message);
    }

    /** Enrich (when enabled) then push a chunk. Returns false to stop the run. */
    const flush = async (chunk: BusinessRecord[]): Promise<boolean> => {
        if (!chunk.length) return state.canContinue();
        // A duplicate must never cost a details lookup or a site visit, so
        // claim the row's slot before any money-spending work happens. Stop
        // claiming at the limit but still export what was already claimed.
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
                ctx.log.warning('The directory is busy right now — keeping listing rows without extra details');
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

    let skippedTasks = 0;
    for (let taskIndex = 0; taskIndex < tasks.length; taskIndex++) {
        if (!state.canContinue()) {
            skippedTasks = tasks.length - taskIndex;
            const message = `Run limit of ${input.maxItems} row(s) reached — ${skippedTasks} remaining search(es) skipped.`;
            ctx.log.warning(message);
            state.addNote(message);
            break;
        }
        const task = tasks[taskIndex];
        const term = task.term;
        const city = task.mode === 'city' ? task.city : '';
        const maxResults = taskLimit(task);
        const taskLabel =
            task.mode === 'keyword' ? term : [term, city].filter(Boolean).join(' | ');
        const meta = {
            category: task.mode === 'city' ? term : term,
            city: city || undefined,
            keyword: task.mode === 'keyword' ? term : undefined,
            mode: task.mode,
            taskIndex,
            taskLabel,
        };

        ctx.log.info(`Searching: ${taskLabel} (up to ${maxResults})`);

        const seen = new Set<string>();
        let pending: BusinessRecord[] = [];
        let accepted = 0;

        // ── Batch 1: the search URL itself (up to 50 cards) ──
        let startIndex = 1;
        let total: number | null = null;
        let exhausted = false;
        const firstUrl = buildSearchUrl(term, city, task.mode);
        if (!firstUrl) {
            ctx.log.warning(LogMessages.cityUnsupported(city || term));
            continue;
        }

        try {
            const { body, status } = await client.fetchHtml(firstUrl);
            if (status === 404) {
                ctx.log.warning(`No results found for "${taskLabel}"`);
                continue;
            }
            total = GelbeSeitenClient.extractTotalCount(body);
            if (total !== null) {
                ctx.log.info(`Search "${taskLabel}": ${total} result(s) in the directory.`);
            }
            const rows = parseListingHtml(body, meta);
            for (const r of rows) {
                if (accepted >= maxResults) break;
                const key = r.profileId || r.profileUrl;
                if (seen.has(key)) continue;
                seen.add(key);
                pending.push(r);
                accepted += 1;
            }
            ctx.log.info(LogMessages.searchBatch(taskLabel, 1, rows.length));
            while (pending.length >= STREAM_CHUNK) {
                const chunk = pending.splice(0, STREAM_CHUNK);
                if (!(await flush(chunk))) {
                    pending = [];
                    break;
                }
            }
            if (rows.length === 0) {
                ctx.log.warning(`No results found for "${taskLabel}"`);
                continue;
            }
            // Page 1 carried rows 1..N; the next batch must start at N+1.
            startIndex = rows.length + 1;
        } catch (e) {
            ctx.log.warning(safeErrorMessage(e));
            continue;
        }

        // ── Batches 2..n: walk until maxResults, or the list ends ──
        let batch = 2;
        while (
            state.canContinue() &&
            accepted < maxResults &&
            !exhausted &&
            batch <= MAX_BATCHES_PER_SEARCH
        ) {
            if (total !== null && startIndex > total) {
                ctx.log.info(`Search "${taskLabel}": reached the end of the result list.`);
                break;
            }
            try {
                const { body, cards } = await client.fetchNextBatch(term, city, task.mode, startIndex);
                if (cards === 0) {
                    exhausted = true;
                    ctx.log.info(`Search "${taskLabel}": reached the end of the result list.`);
                    break;
                }
                const rows = parseListingHtml(body, meta);
                let neu = 0;
                for (const r of rows) {
                    if (accepted >= maxResults) break;
                    const key = r.profileId || r.profileUrl;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    pending.push(r);
                    neu += 1;
                    accepted += 1;
                }
                ctx.log.info(LogMessages.searchBatch(taskLabel, batch, rows.length));
                while (pending.length >= STREAM_CHUNK) {
                    const chunk = pending.splice(0, STREAM_CHUNK);
                    if (!(await flush(chunk))) {
                        pending = [];
                        break;
                    }
                }
                if (neu === 0) {
                    // Only repeats left — the list is exhausted for new rows.
                    exhausted = true;
                    break;
                }
                startIndex += BATCH_SIZE;
                batch += 1;
            } catch (e) {
                ctx.log.warning(safeErrorMessage(e));
                break;
            }
        }

        if (pending.length) await flush(pending);

        ctx.log.info(LogMessages.searchComplete(taskLabel, accepted, maxResults));
    }

    // Cap hit inside the last search: nothing was skipped, but collection stopped.
    if (!skippedTasks && !state.canContinue()) {
        state.addNote(`Run limit of ${input.maxItems} row(s) reached — collection stopped there.`);
    }
}

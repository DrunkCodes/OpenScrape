/**
 * Directory search feature, ported from the proven LeadzKit implementation.
 * Collects results in batches, then enriches + pushes each batch so the
 * rows stream to the dataset live and RAM stays bounded on large jobs.
 */

import type {
    DatasetRecord,
    NormalizedInput,
    NormalizedSearchTask,
    RunContext,
    TherapistRecord,
} from '../types.js';
import type { PtClient } from '../utils/ptClient.js';
import type { RunState } from '../utils/runState.js';
import { buildListingUrl } from '../utils/slugs.js';
import { parseListingHtml } from '../utils/parse.js';
import { enrichProfile } from '../utils/enrich.js';
import { mapWithConcurrency } from '../utils/contacts.js';
import { LogMessages, safeErrorMessage } from '../utils/actorLog.js';

/** Batch enrich+flushed together: the directory grows live. */
const STREAM_CHUNK = 5;

export async function runSearchFeature(
    input: NormalizedInput,
    client: PtClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const tasks: NormalizedSearchTask[] =
        input.searchTasks && input.searchTasks.length
            ? input.searchTasks
            : [{ category: 'therapists', specialty: '', location: 'New York, NY' }];

    const maxPages = Math.max(1, Math.min(input.searchMaxPages ?? 5, 15));
    const enrich = input.enableLeadDetails === true;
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
    const flush = async (chunk: TherapistRecord[]): Promise<boolean> => {
        if (!chunk.length) return state.canContinue();
        let ready = chunk;
        // A duplicate must never cost a profile lookup or a site visit, so
        // claim the row's slot before any money-spending work happens. Stop
        // claiming at the limit but still export what was already claimed.
        const claimed: TherapistRecord[] = [];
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

        if (enrich) {
            if (client.isHardBlocked()) {
                ctx.log.warning('The directory is busy right now — keeping directory rows without extra lead details');
            } else {
                ready = await mapWithConcurrency(claimed, concurrency, async (rec) => {
                    if (client.isHardBlocked()) return rec;
                    return enrichProfile(client, rec);
                });
            }
        } else {
            ready = claimed;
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
        const category = task.category || 'therapists';
        const specialty = task.specialty || '';
        const location = task.location || 'New York, NY';
        const maxResults = taskLimit(task);
        const meta = { category, specialty: specialty || undefined, location, taskIndex };
        const taskLabel = [category, specialty, location].filter(Boolean).join(' | ');

        ctx.log.info(
            `Searching: ${taskLabel} (up to ${maxResults})`,
        );

        const seen = new Set<string>();
        let pending: TherapistRecord[] = [];
        let accepted = 0;

        for (let page = 1; page <= maxPages; page++) {
            if (!state.canContinue() || accepted >= maxResults) break;
            const url = buildListingUrl({ category, specialty, location, page });
            if (!url) {
                ctx.log.warning(LogMessages.locationUnsupported(location));
                break;
            }

            try {
                const { body, status } = await client.fetchHtml(url);
                if (status === 404) {
                    ctx.log.warning(`No directory for "${location}"`);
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
                ctx.log.info(LogMessages.searchPage(location, page, rows.length));
                while (pending.length >= STREAM_CHUNK) {
                    const chunk = pending.splice(0, STREAM_CHUNK);
                    if (!(await flush(chunk))) {
                        pending = [];
                        break;
                    }
                }
                if (neu === 0 && page > 1) break;
                if (rows.length === 0 && page === 1) {
                    ctx.log.warning(`No results found for "${location}"`);
                    break;
                }
            } catch (e) {
                ctx.log.warning(safeErrorMessage(e));
                break;
            }
        }

        if (pending.length) await flush(pending);

        ctx.log.info(LogMessages.searchComplete(location, accepted, maxResults));
    }

    // Cap hit inside the last search: nothing was skipped, but collection stopped.
    if (!skippedTasks && !state.canContinue()) {
        state.addNote(`Run limit of ${input.maxItems} row(s) reached — collection stopped there.`);
    }
}

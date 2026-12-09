/**
 * Business search feature. Collects directory rows page by page, then
 * enriches + pushes each batch so rows stream to the dataset live and RAM
 * stays bounded on large jobs.
 */
import type {
    BusinessRecord,
    DatasetRecord,
    NormalizedInput,
    NormalizedSearchTask,
    RunContext,
} from '../types.js';
import type { TlClient } from '../utils/truelocalClient.js';
import { buildSearchUrl } from '../utils/truelocalClient.js';
import type { RunState } from '../utils/runState.js';
import { parseListingHtml, parseProfileHtml, mergeRecord } from '../utils/parse.js';
import { cardToRecord } from '../utils/mapping.js';
import { LogMessages, safeErrorMessage } from '../utils/actorLog.js';

/** Rows enriched+flushed together: the directory grows live. */
const STREAM_CHUNK = 5;

export async function runSearchFeature(
    input: NormalizedInput,
    client: TlClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const tasks: NormalizedSearchTask[] =
        input.searchTasks && input.searchTasks.length
            ? input.searchTasks
            : [{ keyword: 'plumbers', location: 'Sydney, NSW' }];

    const maxPages = Math.max(1, Math.min(input.searchMaxPages ?? 5, 20));
    const enrich = input.enableProfileDetails === true || input.enableReviews === true;

    /** Rows a single search may contribute (its own limit, else the run limit). */
    const taskLimit = (task: NormalizedSearchTask): number =>
        Math.max(1, Math.min(task.maxResults ?? input.maxTotalItems, 50_000));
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
    if (requested > input.maxTotalItems) {
        const message =
            `Your ${tasks.length} searches ask for ${requested} row(s), but this run is limited to ${input.maxTotalItems} — ` +
            `only ${input.maxTotalItems} row(s) will be exported and the remaining searches are skipped.`;
        ctx.log.warning(message);
        state.addNote(message);
    }

    /** Enrich (when enabled) then push a chunk. Returns false to stop the run. */
    const flush = async (chunk: BusinessRecord[]): Promise<boolean> => {
        if (!chunk.length) return state.canContinue();
        let ready = chunk;
        // A duplicate must never cost a profile visit, so claim the row's
        // slot before any extra work happens. Stop claiming at the limit but
        // still export what was already claimed.
        const claimed: BusinessRecord[] = [];
        let atLimit = false;
        for (const rec of chunk) {
            if (!state.canContinue()) {
                atLimit = true;
                break;
            }
            const slot = state.claimSlot(rec.businessId || rec.profileUrl);
            if (slot === 'stop') {
                atLimit = true;
                break;
            }
            if (slot === 'dup') continue;
            claimed.push(rec);
        }
        if (!claimed.length) return state.canContinue();

        if (enrich) {
            ready = [];
            for (const rec of claimed) {
                try {
                    const html = await client.fetchPage(rec.profileUrl, { maxSessions: 2, settleMs: 4000 });
                    const details = parseProfileHtml(html, input.enableReviews ? input.maxReviewsPerBusiness : 0);
                    if (!input.enableReviews) {
                        details.reviews = undefined;
                    } else if (details.reviews?.length) {
                        rec.reviews = details.reviews;
                        rec.reviewsReturned = details.reviews.length;
                    }
                    const merged = mergeRecord(rec, details, input.maxReviewsPerBusiness);
                    merged.detailsFetched = true;
                    ready.push(merged);
                } catch {
                    ctx.log.warning(LogMessages.detailsFailed(rec.name));
                    ready.push(rec);
                }
            }
        } else {
            ready = claimed;
        }

        for (const rec of ready) {
            await ctx.pushData(rec as DatasetRecord, rec.businessId || rec.profileUrl);
        }
        return !atLimit && state.canContinue();
    };

    let skippedTasks = 0;
    for (let taskIndex = 0; taskIndex < tasks.length; taskIndex++) {
        if (!state.canContinue()) {
            skippedTasks = tasks.length - taskIndex;
            const message = `Run limit of ${input.maxTotalItems} row(s) reached — ${skippedTasks} remaining search(es) skipped.`;
            ctx.log.warning(message);
            state.addNote(message);
            break;
        }
        const task = tasks[taskIndex]!;
        const maxResults = taskLimit(task);
        const taskLabel = [task.keyword, task.location].filter(Boolean).join(' | ');

        ctx.log.info(`Searching: ${taskLabel} (up to ${maxResults})`);

        const seen = new Set<string>();
        let pending: BusinessRecord[] = [];
        let accepted = 0;

        for (let page = 1; page <= maxPages; page++) {
            if (!state.canContinue() || accepted >= maxResults) break;
            const url = buildSearchUrl(task.keyword, task.location, page);

            try {
                const html = await client.fetchPage(url);
                const cards = parseListingHtml(html);
                let fresh = 0;
                for (const card of cards) {
                    if (accepted >= maxResults) break;
                    const key = card.businessId || card.profileUrl;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    pending.push(
                        cardToRecord(card, 'search', {
                            searchKeyword: task.keyword,
                            searchLocation: task.location,
                            searchTaskIndex: taskIndex,
                            searchTaskLabel: taskLabel,
                        }),
                    );
                    fresh += 1;
                    accepted += 1;
                }
                ctx.log.info(LogMessages.searchPage(taskLabel, page, cards.length));
                while (pending.length >= STREAM_CHUNK) {
                    const batch = pending.splice(0, STREAM_CHUNK);
                    if (!(await flush(batch))) {
                        pending = [];
                        break;
                    }
                }
                if (fresh === 0 && page > 1) break;
                if (cards.length === 0 && page === 1) {
                    ctx.log.warning(`No results found for "${taskLabel}"`);
                    break;
                }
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
        state.addNote(`Run limit of ${input.maxTotalItems} row(s) reached — collection stopped there.`);
    }
}

/**
 * Company search feature: browse the directory by service, optionally narrowed
 * to a market.
 *
 * Lookups are independent, so they run side by side — a multi-service run takes
 * as long as its slowest lookup rather than the sum of all of them. Rows stream
 * to the dataset in small batches so results appear immediately and RAM stays
 * bounded. Enrichment (when enabled) fills the same row in place — no second
 * row, nothing dropped.
 */

import type {
    CompanyRecord,
    DatasetRecord,
    NormalizedInput,
    NormalizedSearchTask,
    RunContext,
} from '../types.js';
import type { ClutchClient } from '../utils/clutchClient.js';
import type { RunState } from '../utils/runState.js';
import { buildDirectoryUrl, normalizeLocation, normalizeService } from '../utils/urls.js';
import { extractResultTotal, parseDirectoryPage } from '../utils/parse.js';
import { enrichAll } from '../utils/enrich.js';
import { finaliseRecord, taskLabel } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { safeErrorMessage } from '../utils/safeLog.js';

/** Rows enriched + flushed together: the dataset grows live. */
const STREAM_CHUNK = 5;
/** Companies the directory lists on one page. */
const RESULTS_PER_PAGE = 50;
/** Lookups in flight at once. */
const TASK_CONCURRENCY = 3;
/** Reached after several pages in a row add nothing new. */
const MAX_EMPTY_PAGES = 2;

export async function runCompanySearch(
    input: NormalizedInput,
    client: ClutchClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const tasks = input.searchTasks.length ? input.searchTasks : [];
    if (!tasks.length) return;

    const enrich = input.enableCompanyDetails || input.enableReviews || input.enableLeadDetails;
    const concurrency = Math.max(1, Math.min(input.concurrency, 4));

    /** Rows one lookup may contribute (its own limit, else the run limit). */
    const taskLimit = (task: NormalizedSearchTask): number =>
        Math.max(1, Math.min(task.maxResults ?? input.maxItems, 50_000));
    const hasOwnLimit = (task: NormalizedSearchTask): boolean =>
        typeof task.maxResults === 'number' && task.maxResults > 0;

    const requested = tasks.reduce((sum, task) => sum + (hasOwnLimit(task) ? taskLimit(task) : 0), 0);
    const unlimited = tasks.filter((task) => !hasOwnLimit(task)).length;
    ctx.log.info(
        `Search plan: ${tasks.length} directory lookup(s) — ${requested} row(s) requested` +
            (unlimited ? `, ${unlimited} collecting up to ${input.maxItems}` : '') +
            `, up to ${Math.min(TASK_CONCURRENCY, tasks.length)} at a time.`,
    );
    if (requested > input.maxItems && !input.paywallLimited) {
        const message =
            `Your ${tasks.length} lookups ask for ${requested} row(s), but this run is limited to ` +
            `${input.maxItems} — only ${input.maxItems} row(s) will be exported.`;
        ctx.log.warning(message);
        state.addNote(message);
    }

    /** Enrich (when enabled) then push a chunk. Returns false to stop the run. */
    const flush = async (chunk: CompanyRecord[]): Promise<boolean> => {
        if (!chunk.length) return state.canContinue();
        // A duplicate must never cost a detail fetch, a website visit, or money,
        // so claim the row's slot before any enrichment work happens. Stop
        // claiming at the limit but still export what was already claimed.
        const claimed: CompanyRecord[] = [];
        let atLimit = false;
        for (const rec of chunk) {
            if (!state.canContinue()) {
                atLimit = true;
                break;
            }
            const key = rec.profileId || rec.profileUrl;
            const slot = state.claimSlot(key);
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
            const { reviewsTarget, ...clean } = rec;
            void reviewsTarget;
            await ctx.pushData(finaliseRecord(clean as CompanyRecord) as DatasetRecord, rec.profileId || rec.profileUrl);
        }
        return !atLimit && state.canContinue();
    };

    /** Collect one directory lookup. Returns false when the run cap stopped it early. */
    const runOneTask = async (task: NormalizedSearchTask, taskIndex: number): Promise<boolean> => {
        const label = taskLabel(task);
        const maxResults = taskLimit(task);

        const parsed = normalizeService(task.service);
        if (parsed.error === 'profile_link') {
            ctx.log.warning(
                `"${task.service}" is a company link, not a service — move it to the Company URLs feature.`,
            );
            return false;
        }
        if (!parsed.path) {
            ctx.log.warning(`Lookup "${label}" needs a service (e.g. "developers" or "agencies/digital-marketing").`);
            return false;
        }

        const market = normalizeLocation(task.location || '');
        const directoryUrl = buildDirectoryUrl({ servicePath: parsed.path, location: market, page: 1 });
        ctx.log.info(`Browsing: ${parsed.path}${market ? ` in ${market}` : ''} (up to ${maxResults})`);

        const meta = {
            service: parsed.path,
            location: market,
            taskIndex,
            taskLabel: label,
        };

        const seen = new Set<string>();
        let accepted = 0;
        let emptyPages = 0;
        let total = 0;

        for (let page = 1; accepted < maxResults; page += 1) {
            let rows: CompanyRecord[] = [];
            try {
                const url =
                    page === 1
                        ? directoryUrl
                        : buildDirectoryUrl({ servicePath: parsed.path, location: market, page });
                const { body, status } = await client.fetchHtml(url);
                if (status === 404) {
                    ctx.log.warning(LogMessages.marketUnsupported(parsed.path, market));
                    return false;
                }
                if (status !== 200) {
                    ctx.log.warning(LogMessages.pageFailed());
                    break;
                }
                if (page === 1) {
                    const announced = extractResultTotal(body);
                    if (announced) {
                        total = announced;
                        ctx.log.info(`"${label}": ${announced.toLocaleString('en-US')} companies match.`);
                    }
                }
                rows = parseDirectoryPage(body, meta);
                ctx.log.info(LogMessages.searchBatch(label, page, rows.length));
            } catch (error) {
                ctx.log.warning(safeErrorMessage(error));
                break;
            }

            if (!rows.length) {
                emptyPages += 1;
                if (emptyPages >= MAX_EMPTY_PAGES) break;
                continue;
            }

            const fresh: CompanyRecord[] = [];
            for (const row of rows) {
                if (accepted >= maxResults) break;
                const key = row.profileId || row.profileUrl;
                if (seen.has(key)) continue;
                seen.add(key);
                fresh.push(row);
                accepted += 1;
            }
            if (!fresh.length) {
                emptyPages += 1;
                if (emptyPages >= MAX_EMPTY_PAGES) break;
                continue;
            }
            emptyPages = 0;

            // Stream in chunks until the run cap or this lookup's target is hit.
            for (let i = 0; i < fresh.length; i += STREAM_CHUNK) {
                const chunk = fresh.slice(i, i + STREAM_CHUNK);
                if (!(await flush(chunk))) {
                    ctx.log.info(LogMessages.searchComplete(label, accepted, maxResults));
                    return false;
                }
            }

            if (rows.length < RESULTS_PER_PAGE) break;
        }

        if (total && accepted < Math.min(maxResults, total)) {
            const message =
                `"${label}": ${accepted} of ${total.toLocaleString('en-US')} matching companies collected — ` +
                `raise that lookup's "Max results" for more.`;
            ctx.log.warning(message);
            state.addNote(message);
        }
        ctx.log.info(LogMessages.searchComplete(label, accepted, maxResults));
        return state.canContinue();
    };


    let skippedTasks = 0;
    let cursor = 0;
    const workers = Array.from({ length: Math.min(TASK_CONCURRENCY, tasks.length) }, async () => {
        while (cursor < tasks.length) {
            const index = cursor++;
            if (!state.canContinue()) {
                skippedTasks += 1;
                continue;
            }
            await runOneTask(tasks[index]!, index);
        }
    });
    await Promise.all(workers);

    if (skippedTasks) {
        const message = `Run limit of ${input.maxItems} row(s) reached — ${skippedTasks} remaining lookup(s) skipped.`;
        ctx.log.warning(message);
        state.addNote(message);
    } else if (!state.canContinue() && !input.paywallLimited) {
        state.addNote(`Run limit of ${input.maxItems} row(s) reached — collection stopped there.`);
    }
}

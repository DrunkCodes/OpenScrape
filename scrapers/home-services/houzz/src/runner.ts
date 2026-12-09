/**
 * Runner — orchestrates listing search, professional details, reviews, and the
 * opt-in lead-details phase.
 *
 * Speed comes from bounded parallelism everywhere, with results streaming out
 * from inside the workers:
 *   · several category + location tasks run at once,
 *   · several result sets of the same task are collected at once,
 *   · lead-details enrichment runs in parallel, and each row is written to the
 *     dataset the moment it is ready (light RAM on long runs, live output).
 *
 * Nothing is filtered on lead-details completeness: every professional found is
 * exported, so a run's output is complete and its length is predictable.
 */
import type {
    DatasetRecord,
    NormalizedInput,
    ProfessionalRecord,
    ReviewRecord,
    RunContext,
    RunLogger,
} from './types.js';
import type { HouzzClient } from './utils/client.js';
import { mapWithConcurrency } from './utils/concurrency.js';
import { safeFailureMessage } from './utils/errorHygiene.js';
import { enrichProfessional } from './utils/leadDetails.js';
import {
    buildRecordsFromStores,
    extractProfileUrls,
    extractResultSetInfo,
    parseProfessionalPage,
    parseReviews,
    readListingPayload,
    uniquePhones,
} from './utils/parsers.js';
import { buildListingPath, resultSetOffset } from './utils/slugs.js';
import { SpendingLimitReachedError } from './utils/spendingLimitGuard.js';

/** Category + location tasks collected at once. */
const TASK_CONCURRENCY = 3;
/** Result sets of one task collected at once. */
const RESULT_SET_CONCURRENCY = 2;
/** Lead-details enrichments running at once (network-bound, small payloads). */
const LEAD_DETAILS_CONCURRENCY = 6;
/** Explicit professional / review lookups running at once. */
const LOOKUP_CONCURRENCY = 4;
/** Progress is reported at least this often so a long phase is never silent. */
const PROGRESS_EVERY = 5;

/** Whole-run budget for the lead-details phase (owner-tunable). */
function leadDetailsBudgetMs(): number {
    const raw = Number(process.env.LEAD_DETAILS_BUDGET_SECONDS);
    if (Number.isFinite(raw) && raw > 0) return Math.min(raw, 86_400) * 1000;
    return 900_000;
}

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableSearch) features.push('search');
    if (input.enableProfileDetails) features.push('professional_details');
    if (input.enableReviews) features.push('reviews');
    return features;
}

export function validateInput(input: NormalizedInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox.');
    }
    if (input.enableSearch && !input.searchTasks.length) {
        throw new Error(
            'Search is enabled but no search tasks are defined. Add at least one category + location pair.',
        );
    }
    if (input.enableProfileDetails && !input.profileUrls.length) {
        throw new Error('Professional Details is enabled but no professional links were provided.');
    }
    if (input.enableReviews && !input.reviewProfileUrls.length) {
        throw new Error('Reviews is enabled but no professional links were provided.');
    }
}

export interface RunActorOptions {
    onProgress?: (pushed: number) => void;
}

export interface RunActorResult {
    totalPushed: number;
    stoppedReason: 'completed' | 'max_items';
}

export async function runActor(
    input: NormalizedInput,
    client: HouzzClient,
    ctx: RunContext,
    options: RunActorOptions = {},
): Promise<RunActorResult> {
    let totalPushed = 0;
    /** Rows claimed for output. Checked (and bumped) synchronously so parallel
     *  workers can never overshoot the global cap. */
    let claimed = 0;
    let stopped: 'completed' | 'max_items' = 'completed';
    let spendingLimitReached = false;

    // Started lazily on the first enrichment so a long search phase does not
    // spend the lead-details budget.
    let leadDetailsDeadline = 0;
    let leadDetailsBudgetLogged = false;

    const seen = new Set<string>();
    const log: RunLogger = ctx.log;

    const slotsLeft = (): boolean => claimed < input.maxItems && !spendingLimitReached;

    /** Claim a global output slot for a professional row. */
    const claim = (record: ProfessionalRecord): boolean => {
        if (!slotsLeft()) return false;
        const key = record.proId ?? record.profileUrl ?? record.name;
        if (!key || seen.has(key)) return false;
        seen.add(key);
        claimed += 1;
        return true;
    };

    const pushOne = async (record: DatasetRecord): Promise<boolean> => {
        if (spendingLimitReached) return false;
        const accepted = await ctx.pushData(record);
        if (accepted === false) {
            spendingLimitReached = true;
            log.info('User spending limit reached — stopping further collection to avoid unpaid work.');
            return false;
        }
        totalPushed += 1;
        options.onProgress?.(totalPushed);
        return true;
    };

    /** Enrich and export one professional row (runs inside a worker). */
    const enrichAndPush = async (record: ProfessionalRecord): Promise<boolean> => {
        if (spendingLimitReached) return false;

        if (input.enableLeadDetails) {
            if (leadDetailsDeadline === 0) leadDetailsDeadline = Date.now() + leadDetailsBudgetMs();
            if (Date.now() >= leadDetailsDeadline) {
                // Predictable runs: once the phase budget is spent, remaining
                // professionals are still exported — just with the details
                // already collected.
                if (!leadDetailsBudgetLogged) {
                    leadDetailsBudgetLogged = true;
                    log.warning(
                        'Lead-details time budget reached — remaining professionals are exported with the details already collected.',
                    );
                }
            } else {
                try {
                    await enrichProfessional(record, client, {
                        maxSitePages: input.leadDetailsSiteLookups,
                        concurrency: input.leadDetailsSiteLookups,
                    });
                } catch (error) {
                    log.warning(
                        `Contact lookup hit a problem — keeping the row as collected. (${safeFailureMessage(error)})`,
                    );
                }
            }
        }

        const phones = uniquePhones(3, record.phone);
        if (phones[0]) record.phone = phones[0];
        record.phones = phones;
        if (record.emails.length) record.email = record.emails[0];

        return pushOne(record);
    };

    /** Collect one category + location task. */
    const runTask = async (task: NormalizedInput['searchTasks'][number], taskIndex: number): Promise<void> => {
        const locationLabel = task.location || 'all locations';
        const taskCap = Math.min(task.maxResults, input.maxItems);
        const label = `${task.query} | ${locationLabel}`;
        const path = buildListingPath(task.query, task.location);

        log.info(`Searching: "${task.query}" in "${locationLabel}"`);

        let accepted = 0;
        let exhausted = false;

        for (
            let wave = 1;
            wave <= input.maxResultSetsPerTask && accepted < taskCap && !exhausted && slotsLeft();
            wave += RESULT_SET_CONCURRENCY
        ) {
            const resultSets: number[] = [];
            for (let index = 0; index < RESULT_SET_CONCURRENCY; index += 1) {
                const next = wave + index;
                if (next > input.maxResultSetsPerTask) break;
                resultSets.push(next);
            }

            const collected = await mapWithConcurrency(resultSets, RESULT_SET_CONCURRENCY, async (resultSet) => {
                try {
                    const html = await client.fetchPage(
                        path,
                        resultSet > 1 ? { fi: String(resultSetOffset(resultSet)) } : undefined,
                    );
                    return { html };
                } catch (error) {
                    log.warning(`One batch could not be collected: ${safeFailureMessage(error)}`);
                    return null;
                }
            });

            const batch: ProfessionalRecord[] = [];
            for (const entry of collected) {
                if (!entry) {
                    exhausted = true;
                    continue;
                }

                const payload = readListingPayload(entry.html);
                const info = extractResultSetInfo(payload);
                if (info) log.info(`Available professionals in this category: ${info.totalResults}`);
                if (info && info.hasMore === false && collected.length === 1) exhausted = true;

                const rows = buildRecordsFromStores(
                    payload,
                    task.query,
                    task.location || null,
                    taskIndex,
                    label,
                );

                let added = 0;
                for (const row of rows) {
                    if (accepted + batch.length >= taskCap) break;
                    if (!claim(row)) continue;
                    // Unique, sequential position within this task.
                    row.position = accepted + batch.length + 1;
                    batch.push(row);
                    added += 1;
                }
                if (added === 0) exhausted = true;
            }

            if (batch.length) {
                log.info(
                    input.enableLeadDetails
                        ? `Processing ${batch.length} professional(s) with lead details…`
                        : `Exporting ${batch.length} professional(s)…`,
                );
                let finished = 0;
                const results = await mapWithConcurrency(batch, LEAD_DETAILS_CONCURRENCY, async (row) => {
                    const ok = await enrichAndPush(row);
                    finished += 1;
                    if (finished % PROGRESS_EVERY === 0 || finished === batch.length) {
                        log.info(
                            input.enableLeadDetails
                                ? `Lead details: ${finished}/${batch.length} professional(s) done.`
                                : `Exported: ${finished}/${batch.length} professional(s).`,
                        );
                    }
                    return ok;
                });
                accepted += batch.length;
                if (results.some((ok) => ok === false) && spendingLimitReached) return;
            }
        }

        log.info(`Task "${task.query}": ${accepted} professional(s) matched, ${totalPushed} exported so far.`);
    };

    /** Explicit professional lookups — profile links, or a listing link. */
    const runProfileLookups = async (): Promise<void> => {
        await mapWithConcurrency(input.profileUrls, LOOKUP_CONCURRENCY, async (url) => {
            if (!slotsLeft()) return;

            try {
                const html = await client.fetchPage(url);

                if (/pf~\d+/.test(url)) {
                    const row = parseProfessionalPage(html, url);
                    if (!claim(row)) return;
                    await enrichAndPush(row);
                    return;
                }

                // A listing link expands into every professional it carries.
                const payload = readListingPayload(html);
                const rows = buildRecordsFromStores(payload, null, null, null, null);
                const usable = rows.filter((row) => claim(row));
                if (usable.length) {
                    const results = await mapWithConcurrency(usable, LEAD_DETAILS_CONCURRENCY, (row) =>
                        enrichAndPush(row),
                    );
                    if (results.some((ok) => ok === false) && spendingLimitReached) return;
                }

                const linked = extractProfileUrls(html).filter((link) => !seen.has(link));
                if (!linked.length && !usable.length) {
                    log.warning('No professionals were found on one of the provided links.');
                }

                await mapWithConcurrency(linked, LOOKUP_CONCURRENCY, async (profileUrl) => {
                    if (!slotsLeft()) return;
                    try {
                        const profileHtml = await client.fetchPage(profileUrl);
                        const row = parseProfessionalPage(profileHtml, profileUrl);
                        if (!claim(row)) return;
                        await enrichAndPush(row);
                    } catch {
                        /* skip this one */
                    }
                });
            } catch (error) {
                log.warning(`Details unavailable for one link: ${safeFailureMessage(error)}`);
            }
        });
    };

    /** Reviews published on the professional's own record. */
    const runReviews = async (): Promise<void> => {
        const urls = input.reviewProfileUrls.length ? input.reviewProfileUrls : input.profileUrls;
        await mapWithConcurrency(urls, LOOKUP_CONCURRENCY, async (url) => {
            if (!slotsLeft()) return;
            try {
                const html = await client.fetchPage(url);
                const proId = url.match(/pf~(\d+)/)?.[1] ?? null;
                const proName = html.match(/<title>([^<]+)<\/title>/)?.[1]?.replace(' | Houzz', '').trim() ?? null;
                const reviews: ReviewRecord[] = parseReviews(html, proId, proName, url, 10);
                if (!reviews.length) {
                    log.info('No published reviews were available for one professional.');
                    return;
                }
                for (const review of reviews) {
                    if (claimed >= input.maxItems || spendingLimitReached) return;
                    const key = review.reviewId ?? `${review.proId}-${review.authorName}`;
                    if (key && seen.has(key)) continue;
                    if (key) seen.add(key);
                    claimed += 1;
                    await pushOne(review);
                }
            } catch (error) {
                log.warning(`Reviews unavailable for one professional: ${safeFailureMessage(error)}`);
            }
        });
    };

    try {
        if (input.enableSearch && input.searchTasks.length) {
            await mapWithConcurrency(input.searchTasks, TASK_CONCURRENCY, (task, index) => runTask(task, index));
        }

        if (input.enableProfileDetails && slotsLeft()) {
            await runProfileLookups();
        }

        if (input.enableReviews && slotsLeft()) {
            await runReviews();
        }
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info('User spending limit reached — run finished gracefully.');
        } else {
            throw error;
        }
    }

    if (totalPushed >= input.maxItems) stopped = 'max_items';
    return { totalPushed, stoppedReason: stopped };
}

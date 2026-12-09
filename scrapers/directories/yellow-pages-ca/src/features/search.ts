/**
 * Search feature — directory results for a term inside a location, with
 * in-place lead enrichment. Every discovered business becomes exactly one row:
 * enrichment only ever adds to that row, it never filters it out.
 */
import type { BusinessRecord, NormalizedInput, RunContext } from '../types.js';
import type { BusinessProfile } from '../utils/parse.js';
import type { YellowPagesCaClient } from '../utils/yellowPagesCaClient.js';
import { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { parseSearchPage } from '../utils/parse.js';
import { applyProfile, applyWebsiteContacts, buildReviewRecords, buildSearchRecord } from '../utils/mapping.js';
import { loadProfile, loadWebsiteContacts } from '../utils/profileLoader.js';
import { jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import { searchUrlForPageIndex, withPageNumber } from '../utils/slugs.js';

/** Absolute safety ceiling on result pages per task, independent of input. */
const HARD_PAGE_CAP = 100;

interface PendingRow {
    record: BusinessRecord;
    dedupeKey: string;
    profile: BusinessProfile | null;
}

export async function runSearchFeature(
    input: NormalizedInput,
    client: YellowPagesCaClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    // The full profile is needed for lead details and for public reviews.
    const needProfile = input.enableLeadDetails || input.enableReviews;
    const concurrency = Math.max(1, Math.min(input.concurrency, 8));

    for (const task of input.searchTasks) {
        if (!(await state.canContinue(maxItems))) return;
        if (task.taskIndex > 0) await jitterPause();

        ctx.log.info(LogMessages.searchStart(task.what, task.where, task.maxResults));

        // Set when the run must stop (charge limit reached, storage failure or
        // the global item cap) so parallel workers stop pushing immediately.
        let stopped = false;
        const pushRow = async (entry: PendingRow): Promise<boolean> => {
            if (!(await state.canContinue(maxItems))) return false;
            if (!(await ctx.pushData(entry.record, entry.dedupeKey))) return false;

            if (!input.enableReviews || !entry.profile?.reviews.length) return true;
            const reviews = buildReviewRecords(
                entry.record.listingUrl ?? entry.record.listingId ?? entry.record.name,
                entry.profile,
                input.maxReviewsPerBusiness,
            );
            for (const [index, review] of reviews.entries()) {
                if (!(await state.canContinue(maxItems))) return false;
                if (!(await ctx.pushData(review, `review:${entry.dedupeKey}:${index + 1}`))) return false;
            }
            return true;
        };

        let collected = 0;
        let totalAvailable: number | null = null;
        const pageCap = Math.min(input.maxPagesPerTask ?? HARD_PAGE_CAP, HARD_PAGE_CAP);
        // Deeper pages are walked from the address the directory itself settled
        // on, so a renamed term keeps paging instead of returning to page one.
        let canonicalSearchUrl: string | null = null;

        for (let pageIndex = 0; pageIndex < pageCap; pageIndex += 1) {
            if (collected >= task.maxResults) break;
            if (!(await state.canContinue(maxItems))) return;
            if (pageIndex > 0) await jitterPause(input.delayBetweenRequestsMs, input.delayBetweenRequestsMs + 350);

            const url: string = canonicalSearchUrl
                ? withPageNumber(canonicalSearchUrl, pageIndex + 1)
                : searchUrlForPageIndex(task.what, task.where, pageIndex, input.searchSort);
            const res = await client.fetchHtml(url);
            if (!res.ok || !res.body) {
                ctx.log.warning(
                    pageIndex === 0
                        ? LogMessages.searchUnreachable
                        : LogMessages.searchNoMore(pageIndex + 1),
                );
                break;
            }
            canonicalSearchUrl ??= res.finalUrl || url;

            const { businesses, totalAvailable: total, hasNextPage } = parseSearchPage(res.body);
            totalAvailable ??= total;

            if (!businesses.length) {
                if (pageIndex === 0) ctx.log.warning(LogMessages.searchNoData(task.what, task.where));
                else ctx.log.warning(LogMessages.searchNoMore(pageIndex + 1));
                break;
            }

            // Build this page's rows first (dedupe + per-task cap), so a
            // business already exported never costs an enrichment lookup.
            const localSeen = new Set<string>();
            const pending: PendingRow[] = [];
            for (const card of businesses) {
                if (collected >= task.maxResults) break;
                if (!(await state.canContinue(maxItems))) break;

                const identity = card.listingId ?? card.listingUrl ?? card.name;
                if (localSeen.has(identity)) continue;
                localSeen.add(identity);

                const dedupeKey = `listing:${identity}`;
                if (await state.isDuplicate(dedupeKey)) continue;

                collected += 1;
                pending.push({
                    record: buildSearchRecord(card, task, collected, totalAvailable),
                    dedupeKey,
                    profile: null,
                });
            }

            // Enrich in place with bounded parallelism: the full business
            // profile first, then the business's own site for email contacts.
            // Each row streams to the dataset the moment its own details are
            // ready, so results start arriving during the first batch instead
            // of waiting for the whole page.
            if (needProfile && pending.length) {
                await mapWithConcurrency(pending, concurrency, async (entry) => {
                    if (stopped) return;
                    try {
                        const profile = await loadProfile(client, entry.record.listingUrl ?? entry.record.listingId);
                        if (profile) {
                            entry.profile = profile;
                            applyProfile(entry.record, profile);

                            if (input.enableLeadDetails && entry.record.website) {
                                const contacts = await loadWebsiteContacts(client, entry.record.website);
                                applyWebsiteContacts(entry.record, contacts);
                            }
                        }
                    } catch {
                        // The card already carries useful data — the row still exports.
                        ctx.log.warning(LogMessages.leadFailed(entry.record.listingId ?? entry.record.name));
                    }

                    if (!(await pushRow(entry))) stopped = true;
                });
                if (stopped) return;
            } else {
                for (const entry of pending) {
                    if (!(await pushRow(entry))) return;
                }
            }

            ctx.log.info(LogMessages.searchPage(pageIndex + 1, pending.length, totalAvailable));

            if (!hasNextPage) break;
        }

        ctx.log.info(LogMessages.searchDone(collected));
    }
}


/**
 * Supplier search — directory results for a product or service term, optionally
 * narrowed to one European market, with in-place lead enrichment. Every
 * discovered company becomes exactly one row: enrichment only ever adds to that
 * row, it never filters it out.
 */
import type { CompanyRecord, NormalizedInput, NormalizedSearchTask, RunContext } from '../types.js';
import type { EuropagesClient } from '../utils/europagesClient.js';
import { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { readResultPage } from '../utils/parse.js';
import { applyProfile, applyWebsiteContacts, buildSearchRecord } from '../utils/mapping.js';
import { loadProfile, loadWebsiteContacts } from '../utils/profileLoader.js';
import { jitterPause, mapWithConcurrency } from '../utils/concurrency.js';
import { categoryUrl } from '../utils/slugs.js';

/** Absolute safety ceiling on result pages per task, independent of input. */
const HARD_PAGE_CAP = 100;

interface PendingRow {
    record: CompanyRecord;
    dedupeKey: string;
}

export async function runSearchFeature(
    input: NormalizedInput,
    client: EuropagesClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const needProfile = input.enableLeadDetails;
    const concurrency = Math.max(1, Math.min(input.concurrency, 8));

    for (const task of input.searchTasks) {
        if (!(await state.canContinue(maxItems))) return;
        if (task.taskIndex > 0) await jitterPause();

        let marketSlug = task.countrySlug;
        const requestedMarket = task.country;

        if (requestedMarket && !marketSlug) {
            // The directory serves no country page for this market — search the
            // whole European directory rather than pretending to filter.
            ctx.log.warning(LogMessages.searchMarketFallback(requestedMarket, task.what));
        }

        ctx.log.info(LogMessages.searchStart(task.what, requestedMarket ?? 'all of Europe', task.maxResults));

        let collected = 0;
        let totalAvailable: number | null = null;
        const pageCap = Math.min(input.maxPagesPerTask ?? HARD_PAGE_CAP, HARD_PAGE_CAP);

        for (let pageIndex = 0; pageIndex < pageCap; pageIndex += 1) {
            if (collected >= task.maxResults) break;
            if (!(await state.canContinue(maxItems))) return;
            if (pageIndex > 0) await jitterPause(input.delayBetweenRequestsMs, input.delayBetweenRequestsMs + 350);

            const url = categoryUrl(task.what, marketSlug, pageIndex);
            let res = await client.fetchHtml(url);

            // A market page can be missing even for a supported market (no
            // suppliers there yet) — retry the same term across all of Europe.
            if (pageIndex === 0 && !res.ok && marketSlug) {
                ctx.log.warning(LogMessages.searchMarketFallback(requestedMarket ?? marketSlug, task.what));
                marketSlug = null;
                res = await client.fetchHtml(categoryUrl(task.what, null, 0));
            }

            if (!res.ok || !res.body) {
                ctx.log.warning(LogMessages.searchNoMore(pageIndex + 1));
                break;
            }

            const { companies, totalAvailable: total, totalPages } = readResultPage(res.body);
            totalAvailable ??= total;

            if (!companies.length) {
                if (pageIndex === 0) {
                    ctx.log.warning(LogMessages.searchNoData(task.what, requestedMarket ?? 'all of Europe'));
                } else {
                    ctx.log.warning(LogMessages.searchNoMore(pageIndex + 1));
                }
                break;
            }

            const effectiveTask: NormalizedSearchTask = { ...task, country: marketSlug ? requestedMarket : null };

            // Build this page's rows first (dedupe + per-task cap), so a company
            // already exported never costs an enrichment lookup.
            const localSeen = new Set<string>();
            const pending: PendingRow[] = [];
            for (const card of companies) {
                if (collected >= task.maxResults) break;
                if (!(await state.canContinue(maxItems))) break;

                const identity = card.companyId ?? card.companyUrl ?? card.name;
                if (localSeen.has(identity)) continue;
                localSeen.add(identity);

                const dedupeKey = `company:${identity}`;
                if (await state.isDuplicate(dedupeKey)) continue;

                collected += 1;
                pending.push({
                    record: buildSearchRecord(card, effectiveTask, collected, totalAvailable),
                    dedupeKey,
                });
            }

            // Enrich in place with bounded parallelism: the full company profile
            // first, then the company's own site for email contacts. Each row is
            // exported the moment its own enrichment finishes, so results appear
            // as they are collected instead of waiting on the slowest company.
            let pushed = 0;
            await mapWithConcurrency(pending, needProfile ? concurrency : pending.length, async (entry) => {
                if (needProfile) {
                    try {
                        const profile = await loadProfile(client, entry.record.companyUrl ?? entry.record.companyId);
                        if (profile) {
                            applyProfile(entry.record, profile, input.maxProductsPerCompany);

                            if (entry.record.website && entry.record.emails.length === 0) {
                                const contacts = await loadWebsiteContacts(client, entry.record.website);
                                applyWebsiteContacts(entry.record, contacts);
                            }
                        }
                    } catch {
                        // The card already carries useful data — the row still exports.
                        ctx.log.warning(LogMessages.leadFailed(entry.record.companyId ?? entry.record.name));
                    }
                }

                if (!(await state.canContinue(maxItems))) return;
                if (await ctx.pushData(entry.record, entry.dedupeKey)) pushed += 1;
            });

            if (needProfile && input.delayBetweenRequestsMs > 200) {
                await jitterPause(input.delayBetweenRequestsMs, input.delayBetweenRequestsMs + 250);
            }

            if (!(await state.canContinue(maxItems))) return;

            ctx.log.info(LogMessages.searchPage(pageIndex + 1, pushed, totalAvailable));

            if (totalPages != null && pageIndex + 1 >= totalPages) break;
        }

        ctx.log.info(LogMessages.searchDone(collected));
    }
}

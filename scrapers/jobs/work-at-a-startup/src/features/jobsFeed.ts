/**
 * Jobs + companies discovery feature.
 */

import type { NormalizedInput, RunContext } from '../types.js';
import type { RunState } from '../utils/runState.js';
import {
    companyToRecord,
    isRemoteLocation,
    listingToJobRecord,
    matchesKeywords,
    workplaceTypeOf,
} from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import {
    htmlToText,
    type ListingJob,
    type WorkAtAStartupClient,
} from '../utils/workAtAStartupClient.js';
import { mapWithConcurrency, sleep } from '../utils/concurrency.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';

const LISTING_CONCURRENCY = 2;
const DETAIL_CONCURRENCY = 3;
const MAX_LISTING_TASKS = 30;

interface ListingTask {
    role: string;
}

/**
 * Board views this run will collect — one per role. Roles are the board's
 * own filter; keywords narrow the returned cards by board-text match and
 * are recorded on every row as context.
 */
export function buildListingTasks(input: NormalizedInput): ListingTask[] {
    const seen = new Set<string>();
    const tasks: ListingTask[] = [];
    for (const raw of input.jobRoles.length ? input.jobRoles : ['all']) {
        const role = raw.trim().toLowerCase().replace(/\s+/g, '-') || 'all';
        if (seen.has(role)) continue;
        seen.add(role);
        tasks.push({ role });
        if (tasks.length >= MAX_LISTING_TASKS) return tasks;
    }
    return tasks;
}

export async function runJobsFeed(
    input: NormalizedInput,
    client: WorkAtAStartupClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const wantJobs = input.enableJobs;
    const wantCompanies = input.enableCompanies;
    if (!wantJobs && !wantCompanies) return;

    // Per-view cap (sibling jobs-actor semantics): each role board view
    // contributes up to feedMaxJobs listings. 0 = no per-view cap.
    const perViewCap = input.feedMaxJobs > 0 ? input.feedMaxJobs : Number.MAX_SAFE_INTEGER;
    const companyCap = input.feedMaxCompanies > 0 ? input.feedMaxCompanies : Number.MAX_SAFE_INTEGER;

    const tasks = buildListingTasks(input);
    const keywordLabel = input.jobKeywords.length ? input.jobKeywords.join(', ') : null;
    ctx.log.info(LogMessages.boardStart(tasks.length));

    const seenJobs = new Map<string, { row: ListingJob; searchQuery: string | null }>();
    let firstTask = true;

    await mapWithConcurrency(tasks, LISTING_CONCURRENCY, async (task) => {
        if (!state.canContinue()) return;
        try {
            if (firstTask) {
                firstTask = false;
                await client.warmSession();
            } else {
                await sleep(400 + Math.floor(Math.random() * 600));
            }
            const { jobs } = await client.listJobs(task.role);
            const label = keywordLabel ?? (task.role === 'all' ? null : task.role);
            let kept = 0;
            for (const row of jobs) {
                if (kept >= perViewCap) break;
                if (row == null || typeof row.id !== 'number') continue;
                if (!matchesKeywords(row, input.jobKeywords)) continue;
                kept += 1;
                const key = String(row.id);
                if (!seenJobs.has(key)) {
                    seenJobs.set(key, { row, searchQuery: label });
                }
            }
        } catch (error) {
            ctx.log.warning(`${LogMessages.boardSkip} (${safeErrorMessage(error)})`);
        }
    });

    let listings = [...seenJobs.values()];
    if (input.feedRemoteOnly) {
        listings = listings.filter(({ row }) => isRemoteLocation(row.location ?? null) === true);
        ctx.log.info(LogMessages.remoteFilter(listings.length));
    }
    ctx.log.info(LogMessages.boardFound(listings.length));

    const companySlugs = new Map<string, string | null>();

    for (const { row, searchQuery } of listings) {
        if (!state.canContinue()) break;
        if (!wantJobs) break;
        const record = listingToJobRecord(row, searchQuery, 'jobs_feed');
        if (row.companySlug) companySlugs.set(row.companySlug, searchQuery);

        if (input.enableLeadDetails) {
            try {
                const { job } = await client.getJobDetail(String(row.id));
                record.salaryRange = job.salaryRange ?? record.salaryRange;
                record.equityRange = job.equityRange ?? null;
                record.sponsorsVisa = job.sponsorsVisa ?? null;
                record.minExperience = job.minExperience ?? null;
                if (job.location) {
                    record.location = job.location;
                    record.workplaceType = workplaceTypeOf(job.location);
                    record.remote = isRemoteLocation(job.location);
                }
                record.description = htmlToText(job.descriptionHtml);
                record.detailsFetched = true;
                await sleep(250 + Math.floor(Math.random() * 400));
            } catch (error) {
                if (error instanceof SpendingLimitReachedError) throw error;
                ctx.log.warning(LogMessages.jobEnrichFailed);
            }
        }

        const dedupeKey = `job:${record.jobId}`;
        if (state.isDuplicate(dedupeKey)) continue;
        const cont = await ctx.pushData(record, dedupeKey);
        if (cont === false) throw new SpendingLimitReachedError();
    }

    if (!wantCompanies) return;

    const slugs = [...companySlugs.entries()].slice(0, Math.min(companySlugs.size, companyCap));
    ctx.log.info(LogMessages.companiesStart(slugs.length));

    await mapWithConcurrency(slugs, DETAIL_CONCURRENCY, async ([slug, searchQuery]) => {
        if (!state.canContinue()) return;
        const dedupeKey = `company:${slug.toLowerCase()}`;
        if (state.isDuplicate(dedupeKey)) return;
        try {
            const { company } = await client.getCompany(slug);
            const record = companyToRecord(company, {
                featureType: 'company_profiles',
                searchQuery,
                source: 'company_directory',
                withLeadDetails: input.enableLeadDetails,
            });
            const cont = await ctx.pushData(record, dedupeKey);
            if (cont === false) throw new SpendingLimitReachedError();
            await sleep(250 + Math.floor(Math.random() * 400));
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            ctx.log.warning(`${LogMessages.companySkipped} (${safeErrorMessage(error)})`);
        }
    });
}

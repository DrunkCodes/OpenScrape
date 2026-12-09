import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { JobsClient } from '../utils/jobsClient.js';
import { fetchGoogleJobsViaPlaywright } from '../utils/sessionBootstrap.js';
import { SEARCH_TASK_CONCURRENCY } from './searchCore.js';

async function sleep(ms: number): Promise<void> {
    if (ms <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, ms));
}

class AsyncLock {
    private chain = Promise.resolve();

    run<T>(fn: () => Promise<T>): Promise<T> {
        const run = this.chain.then(fn, fn);
        this.chain = run.then(
            () => undefined,
            () => undefined,
        );
        return run;
    }
}

async function fetchSearchPage(
    input: NormalizedInput,
    task: { query: string; location: string; jobsPerQuery: number },
    parseOptions: Parameters<JobsClient['parseSearchHtml']>[1],
    ctx: RunContext,
    page: number,
    nextPageToken: string | null,
    jobsNeeded: number,
) {
    ctx.log.info(page === 1 ? LogMessages.searchStart : LogMessages.searchPage(page));

    let streamed = 0;
    const streamLock = new AsyncLock();
    const { runState } = ctx;

    const result = await fetchGoogleJobsViaPlaywright({
        query: task.query,
        location: task.location || undefined,
        language: input.language,
        country: input.country,
        domain: input.domain,
        headless: true,
        nextPageToken,
        radiusKm: input.radiusKm,
        datePosted: input.jobDatePosted,
        jobTypes: input.jobTypes,
        jobRemote: input.jobRemote,
        uule: input.uule,
        uds: input.uds,
        chips: input.chips,
        maxJobs: jobsNeeded,
        parseContext: parseOptions,
        shouldContinue: () => runState.canContinue(input.maxItems),
        onJobEnriched: async (job) => {
            await streamLock.run(async () => {
                if (streamed >= jobsNeeded) return;
                if (!(await runState.canContinue(input.maxItems))) return;

                const before = await runState.getTotalPushed();
                const limitReached = await ctx.pushData({
                    ...job,
                    page,
                });
                if ((await runState.getTotalPushed()) <= before) return;

                streamed += 1;
                if (streamed === 1) {
                    ctx.log.info(LogMessages.firstJobSaved(job.title ?? 'Job'));
                }

                if (limitReached) return;
            });
        },
        log: (message) => ctx.log.info(message),
    });

    if (!result.hasJobs) {
        throw new Error('No jobs found for this page');
    }

    if (streamed > 0) {
        ctx.log.info(LogMessages.searchReady);
    }

    return {
        nextPageToken: result.nextPageToken ?? null,
        streamed,
    };
}

export async function runSearch(input: NormalizedInput, _client: JobsClient, ctx: RunContext): Promise<void> {
    const { runState } = ctx;

    ctx.log.info(
        `Search: ${input.searchTasks.length} keyword(s), up to ${SEARCH_TASK_CONCURRENCY} in parallel`,
    );

    await mapWithConcurrency(input.searchTasks, SEARCH_TASK_CONCURRENCY, async (task) => {
        if (!(await runState.canContinue(input.maxItems))) return;

        const totalAtStart = await runState.getTotalPushed();
        const target = Math.min(task.jobsPerQuery, input.maxItems - totalAtStart);
        if (target <= 0) return;

        ctx.log.info(`Keyword ${task.taskIndex + 1}: "${task.label}" — collecting up to ${target} jobs`);

        let page = 0;
        let nextPageToken: string | null = null;

        while (
            page < input.maxPagesPerQuery
            && (await runState.canContinue(input.maxItems))
            && (await runState.getTotalPushed()) - totalAtStart < target
        ) {
            page += 1;
            const pushedForTask = (await runState.getTotalPushed()) - totalAtStart;
            const jobsNeeded = target - pushedForTask;

            const parseOptions = {
                searchQuery: task.query,
                searchLocation: task.location || null,
                searchTaskIndex: task.taskIndex,
                searchTaskLabel: task.label,
                page,
                includeRaw: input.includeRaw,
            };

            let result;
            try {
                result = await fetchSearchPage(
                    input,
                    task,
                    parseOptions,
                    ctx,
                    page,
                    nextPageToken,
                    jobsNeeded,
                );
            } catch {
                ctx.log.warning(`Could not load page ${page} for "${task.label}" — moving on`);
                break;
            }

            if (!(await runState.canContinue(input.maxItems))) break;

            if (!result.streamed) {
                ctx.log.info(LogMessages.pageEmpty(page));
                break;
            }

            nextPageToken = result.nextPageToken;
            if (!nextPageToken) break;

            ctx.log.info(`"${task.label}" page ${page}: ${result.streamed} new job(s) — loading next page…`);
            await sleep(input.requestDelayMs);
        }

        const found = (await runState.getTotalPushed()) - totalAtStart;
        ctx.log.info(LogMessages.searchComplete(task.label, found, target));
    });

    const totalPushed = await runState.getTotalPushed();
    ctx.log.info(`Google Jobs finished — ${totalPushed} job(s) saved`);

    if (totalPushed === 0 && input.enableJobSearch) {
        ctx.log.warning(LogMessages.noResults);
    }
}
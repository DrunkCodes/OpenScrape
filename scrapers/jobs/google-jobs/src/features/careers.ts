import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import type { CareersClient } from '../utils/careersClient.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { SEARCH_TASK_CONCURRENCY } from './searchCore.js';

async function sleep(ms: number): Promise<void> {
    if (ms <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runCareers(input: NormalizedInput, client: CareersClient, ctx: RunContext): Promise<void> {
    const { runState } = ctx;

    ctx.log.info(`Google Careers: ${input.searchTasks.length} keyword(s), up to ${SEARCH_TASK_CONCURRENCY} in parallel`);

    await mapWithConcurrency(input.searchTasks, SEARCH_TASK_CONCURRENCY, async (task) => {
        if (!(await runState.canContinue(input.maxItems))) return;

        const totalAtStart = await runState.getTotalPushed();
        const target = Math.min(task.jobsPerQuery, input.maxItems - totalAtStart);
        if (target <= 0) return;

        ctx.log.info(`Google Careers keyword ${task.taskIndex + 1}: "${task.label}" — collecting up to ${target} jobs`);

        const seen = new Set<string>();
        let pageIndex = 0;
        let nextPageToken: string | null = null;

        while (
            pageIndex < input.maxPagesPerQuery
            && (await runState.canContinue(input.maxItems))
            && (await runState.getTotalPushed()) - totalAtStart < target
        ) {
            let result;
            try {
                result = await client.fetchSearchPage({
                    query: task.query,
                    location: task.location || undefined,
                    page: pageIndex,
                    pageToken: nextPageToken,
                    searchQuery: task.query,
                    searchLocation: task.location || null,
                    searchTaskIndex: task.taskIndex,
                    searchTaskLabel: task.label,
                    includeRaw: input.includeRaw,
                });
            } catch {
                ctx.log.warning(`Could not load Google Careers page ${pageIndex + 1} for "${task.label}" — moving on`);
                break;
            }

            const fresh = result.jobs.filter((job) => {
                const key = job.jobId ?? `${job.title}|${job.company}|${job.location}`;
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            });

            if (!fresh.length) {
                ctx.log.info(LogMessages.pageEmpty(pageIndex + 1));
                break;
            }

            for (const job of fresh) {
                if (!(await runState.canContinue(input.maxItems))) break;
                if ((await runState.getTotalPushed()) - totalAtStart >= target) break;

                const limitReached = await ctx.pushData({ ...job, page: pageIndex + 1 });
                if (limitReached) break;
            }

            if (await runState.isSpendingLimitReached()) break;

            nextPageToken = result.nextPageToken;
            if (!nextPageToken) break;

            pageIndex = Number.parseInt(nextPageToken, 10);
            if (!Number.isFinite(pageIndex)) break;

            ctx.log.info(`Google Careers "${task.label}" page ${pageIndex + 1}: ${fresh.length} new job(s) — loading next page…`);
            await sleep(input.requestDelayMs);
        }

        const found = (await runState.getTotalPushed()) - totalAtStart;
        ctx.log.info(LogMessages.careersComplete(task.label, found, target));
    });

    const totalPushed = await runState.getTotalPushed();
    ctx.log.info(`Google Careers finished — ${totalPushed} job(s) saved`);
}
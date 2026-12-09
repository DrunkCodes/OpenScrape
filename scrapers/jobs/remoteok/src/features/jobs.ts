import { mapApiJob, passesJobFilters } from '../parsers/job.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { RemoteOkClient } from '../utils/remoteOkClient.js';
import type { JobRunState } from '../utils/runState.js';

export const SEARCH_CONCURRENCY = 4;

interface SearchTask {
    label: string;
    keyword: string;
    tags?: string[];
    searchTag?: string | null;
}

function buildSearchTasks(input: NormalizedInput): SearchTask[] {
    const tasks: SearchTask[] = [];
    const keywords = input.jobKeywords.length ? input.jobKeywords : [''];

    if (input.jobTags.length) {
        for (const tag of input.jobTags) {
            for (const keyword of keywords) {
                tasks.push({
                    label: keyword ? `${keyword} · ${tag}` : tag,
                    keyword,
                    tags: [tag],
                    searchTag: tag,
                });
            }
        }
        return tasks;
    }

    for (const keyword of keywords) {
        tasks.push({
            label: keyword || 'latest listings',
            keyword,
            searchTag: null,
        });
    }

    return tasks;
}

export async function runJobs(
    input: NormalizedInput,
    client: RemoteOkClient,
    ctx: RunContext,
    state: JobRunState,
): Promise<void> {
    const tasks = buildSearchTasks(input);
    ctx.log.info(LogMessages.searchBatchStart(tasks.length));

    await mapWithConcurrency(tasks, SEARCH_CONCURRENCY, async (task) => {
        if (!(await state.canContinue(input.maxItems))) return;

        const target = input.jobsPerQuery;
        ctx.log.info(LogMessages.jobSearchStart(task.label, target));

        let pushedForTask = 0;

        try {
            const { jobs } = await client.fetchJobs(task.tags);
            const filters = {
                keyword: task.keyword,
                title: input.jobTitle,
                company: input.jobCompany,
                location: input.jobLocation,
                datePosted: input.jobDatePosted,
            };

            for (const [index, apiJob] of jobs.entries()) {
                if (pushedForTask >= target) break;
                if (!(await state.canContinue(input.maxItems))) break;
                if (!passesJobFilters(apiJob, filters)) continue;

                const jobId = String(apiJob.id ?? '');
                if (!jobId || (await state.hasJobKey(jobId))) continue;

                const record = mapApiJob(apiJob, {
                    featureType: 'job',
                    searchQuery: task.keyword || null,
                    searchTag: task.searchTag ?? null,
                    position: index + 1,
                    includeRaw: input.includeRaw,
                });

                if (!record) continue;
                if (!(await state.claimJobKey(jobId, input.maxItems))) break;
                await ctx.pushData(record);
                pushedForTask += 1;
            }
        } catch {
            ctx.log.warning(LogMessages.jobSearchPaused);
        }

        ctx.log.info(LogMessages.jobSearchComplete(task.label, pushedForTask));
    });

    const total = await state.getTotalPushed();
    ctx.log.info(LogMessages.jobRunPartial(total));
}
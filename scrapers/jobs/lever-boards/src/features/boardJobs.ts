import { mapBoardJob, passesJobFilters } from '../parsers/job.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency, KEYWORD_CONCURRENCY } from '../utils/concurrency.js';
import type { LeverClient } from '../utils/leverClient.js';
import type { RunState } from '../utils/runState.js';

interface SearchTask {
    label: string;
    keyword: string;
    companySlug: string;
}

function buildSearchTasks(input: NormalizedInput): SearchTask[] {
    const keywords = input.jobKeywords.length ? input.jobKeywords : [''];
    const tasks: SearchTask[] = [];
    for (const companySlug of input.companySlugs) {
        for (const keyword of keywords) {
            tasks.push({
                label: keyword ? `${keyword} · ${companySlug}` : companySlug,
                keyword,
                companySlug,
            });
        }
    }
    return tasks;
}

export async function runBoardJobs(
    input: NormalizedInput,
    client: LeverClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const tasks = buildSearchTasks(input);
    ctx.log.info(LogMessages.searchBatchStart(tasks.length));

    await mapWithConcurrency(tasks, KEYWORD_CONCURRENCY, async (task) => {
        if (!(await state.canContinue(input.maxItems))) return;
        ctx.log.info(LogMessages.jobSearchStart(task.label, input.jobsPerCompany));

        let pushedForTask = 0;
        try {
            const jobs = await client.fetchCompanyJobs(task.companySlug);
            let companyName: string | null = null;
            try {
                companyName = await client.fetchCompanyName(task.companySlug);
            } catch {
                /* rows still export with a null company — never drop */
            }
            const filters = {
                keyword: task.keyword,
                location: input.jobLocation,
                department: input.jobDepartment,
                remoteOnly: input.remoteOnly,
                datePosted: input.jobDatePosted,
            };

            for (const [index, boardJob] of jobs.entries()) {
                if (pushedForTask >= input.jobsPerCompany) break;
                if (!(await state.canContinue(input.maxItems))) break;
                if (!passesJobFilters(boardJob, filters)) continue;

                const dedupeKey = `${task.companySlug}::${boardJob.jobId}`;
                if (await state.hasKey(dedupeKey)) continue;

                let enriched = boardJob;
                let detailsFetched = false;
                if (input.searchFetchFullDetails) {
                    try {
                        const detail = await client.fetchJobDetail(task.companySlug, boardJob.jobId);
                        if (detail?.descriptionText || detail?.descriptionHtml) {
                            enriched = {
                                ...boardJob,
                                descriptionHtml: detail.descriptionHtml ?? boardJob.descriptionHtml,
                                descriptionText: detail.descriptionText ?? boardJob.descriptionText,
                                location: detail.location ?? boardJob.location,
                                department: detail.department ?? boardJob.department,
                                team: detail.team ?? boardJob.team,
                                commitment: detail.commitment ?? boardJob.commitment,
                                workplaceType: detail.workplaceType ?? boardJob.workplaceType,
                                applyUrl: detail.applyUrl ?? boardJob.applyUrl,
                                postedAt: detail.postedAt ?? boardJob.postedAt,
                            };
                            detailsFetched = true;
                        }
                    } catch {
                        /* keep fast card — never drop the row */
                    }
                }

                const record = mapBoardJob(
                    companyName ? { ...enriched, company: companyName } : enriched,
                    {
                    featureType: 'board_job',
                    searchQuery: task.keyword || null,
                    searchCompany: task.companySlug,
                    position: index + 1,
                    detailsFetched,
                });
                if (!record) continue;

                const pushed = await ctx.pushData(record, dedupeKey);
                if (!pushed) break;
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

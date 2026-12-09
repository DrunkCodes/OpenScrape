import { mapBoardJob, passesJobFilters } from '../parsers/job.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency, KEYWORD_CONCURRENCY } from '../utils/concurrency.js';
import type { GreenhouseClient } from '../utils/greenhouseClient.js';
import type { RunState } from '../utils/runState.js';

interface SearchTask {
    label: string;
    keyword: string;
    boardToken: string;
}

function buildSearchTasks(input: NormalizedInput): SearchTask[] {
    const keywords = input.jobKeywords.length ? input.jobKeywords : [''];
    const tasks: SearchTask[] = [];
    for (const boardToken of input.boardTokens) {
        for (const keyword of keywords) {
            tasks.push({
                label: keyword ? `${keyword} · ${boardToken}` : boardToken,
                keyword,
                boardToken,
            });
        }
    }
    return tasks;
}

export async function runBoardJobs(
    input: NormalizedInput,
    client: GreenhouseClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const tasks = buildSearchTasks(input);
    ctx.log.info(LogMessages.searchBatchStart(tasks.length));

    await mapWithConcurrency(tasks, KEYWORD_CONCURRENCY, async (task) => {
        if (!(await state.canContinue(input.maxItems))) return;
        ctx.log.info(LogMessages.jobSearchStart(task.label, input.jobsPerBoard));

        let pushedForTask = 0;
        try {
            const jobs = await client.fetchBoardJobs(task.boardToken);
            const filters = {
                keyword: task.keyword,
                location: input.jobLocation,
                department: input.jobDepartment,
                datePosted: input.jobDatePosted,
            };

            for (const [index, boardJob] of jobs.entries()) {
                if (pushedForTask >= input.jobsPerBoard) break;
                if (!(await state.canContinue(input.maxItems))) break;
                if (!passesJobFilters(boardJob, filters)) continue;

                const dedupeKey = `${task.boardToken}::${boardJob.jobId}`;
                if (await state.hasKey(dedupeKey)) continue;

                let enriched = boardJob;
                let detailsFetched = false;
                if (input.searchFetchFullDetails) {
                    try {
                        const detail = await client.fetchJobDetail(task.boardToken, boardJob.jobId);
                        if (detail?.descriptionText || (detail && (detail.departments.length || detail.offices.length))) {
                            enriched = {
                                ...boardJob,
                                descriptionHtml: detail.descriptionHtml ?? boardJob.descriptionHtml,
                                descriptionText: detail.descriptionText ?? boardJob.descriptionText,
                                departments: detail.departments.length ? detail.departments : boardJob.departments,
                                offices: detail.offices.length ? detail.offices : boardJob.offices,
                                location: detail.location ?? boardJob.location,
                                applyUrl: detail.applyUrl ?? boardJob.applyUrl,
                            };
                            detailsFetched = true;
                        }
                    } catch {
                        /* keep fast card — never drop the row */
                    }
                }

                const record = mapBoardJob(enriched, {
                    featureType: 'board_job',
                    searchQuery: task.keyword || null,
                    searchBoard: task.boardToken,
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

import { mapFeedJob, passesJobFilters } from '../parsers/job.js';
import type { NormalizedInput, RunContext, WwrFeedJob } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency, KEYWORD_CONCURRENCY } from '../utils/concurrency.js';
import { categoryFeedUrls } from '../utils/mapping.js';
import type { RunState } from '../utils/runState.js';
import type { WwrClient } from '../utils/wwrClient.js';

const CATEGORY_FETCH_CONCURRENCY = 3;

interface SearchTask {
    label: string;
    keyword: string;
    categorySlug: string;
}

function buildSearchTasks(input: NormalizedInput): SearchTask[] {
    const feeds = categoryFeedUrls(input.jobCategories);
    const keywords = input.jobKeywords.length ? input.jobKeywords : [''];
    const tasks: SearchTask[] = [];
    for (const feed of feeds) {
        for (const keyword of keywords) {
            tasks.push({
                label: keyword ? `${keyword} · ${feed.slug}` : feed.slug,
                keyword,
                categorySlug: feed.slug,
            });
        }
    }
    return tasks;
}

export async function runJobSearch(
    input: NormalizedInput,
    client: WwrClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const tasks = buildSearchTasks(input);
    ctx.log.info(LogMessages.searchBatchStart(tasks.length));

    // Fetch each unique category feed once — keyword tasks share the result
    // instead of re-requesting the same feed per keyword.
    const uniqueSlugs = [...new Set(tasks.map((t) => t.categorySlug))];
    const feedCache = new Map<string, WwrFeedJob[]>();
    await mapWithConcurrency(uniqueSlugs, CATEGORY_FETCH_CONCURRENCY, async (slug) => {
        try {
            feedCache.set(slug, await client.fetchCategoryJobs(slug));
        } catch {
            feedCache.set(slug, []);
            ctx.log.warning(LogMessages.jobSearchPaused);
        }
    });

    await mapWithConcurrency(tasks, KEYWORD_CONCURRENCY, async (task) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.jobSearchStart(task.label, input.jobsPerQuery));

        let pushedForTask = 0;
        const jobs = feedCache.get(task.categorySlug) ?? [];
        const filters = {
            keyword: task.keyword,
            company: input.jobCompany,
            location: input.jobLocation,
            datePosted: input.jobDatePosted,
        };

        for (const [index, feedJob] of jobs.entries()) {
            if (pushedForTask >= input.jobsPerQuery) break;
            if (!(await state.canContinue(maxItems))) break;
            if (!passesJobFilters(feedJob, filters)) continue;

            const dedupeKey = `${task.categorySlug}::${feedJob.jobId}`;
            if (await state.hasKey(dedupeKey)) continue;

            let enriched = feedJob;
            let detailsFetched = false;
            if (input.searchFetchFullDetails) {
                try {
                    const detail = await client.fetchJobDetail(feedJob.jobUrl);
                    if (detail) {
                        enriched = {
                            ...feedJob,
                            descriptionHtml: detail.descriptionHtml ?? feedJob.descriptionHtml,
                            descriptionText: detail.descriptionText ?? feedJob.descriptionText,
                            companyUrl: detail.companyUrl ?? feedJob.companyUrl,
                            companyLogo: detail.companyLogo ?? feedJob.companyLogo,
                            location: detail.location ?? feedJob.location,
                            jobType: detail.jobType ?? feedJob.jobType,
                            tags: detail.tags.length ? detail.tags : feedJob.tags,
                        };
                        detailsFetched = true;
                    }
                } catch {
                    /* keep fast card — never drop the row */
                }
            }

            const record = mapFeedJob(enriched, {
                featureType: 'job',
                searchQuery: task.keyword || null,
                searchCategory: task.categorySlug,
                position: index + 1,
                detailsFetched,
            });
            if (!record) continue;

            const pushed = await ctx.pushData(record, dedupeKey);
            if (!pushed) break;
            pushedForTask += 1;
        }

        ctx.log.info(LogMessages.jobSearchComplete(task.label, pushedForTask));
    });

    const total = await state.getTotalPushed();
    ctx.log.info(LogMessages.jobRunPartial(total));
}

import { expandJobKeywords } from '../discovery/jobQueryPlanner.js';
import { DATE_POSTED_DAYS } from '../parsers/job.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import type { GlassdoorClient } from '../utils/glassdoorClient.js';
import { pushJobListing } from './jobPipeline.js';

export async function runJobs(input: NormalizedInput, client: GlassdoorClient, ctx: RunContext): Promise<void> {
    const queries = input.jobKeywords.length ? input.jobKeywords : [''];
    let total = 0;

    const resolved = await client.resolveLocation(input.jobLocation, input.remoteOnly);
    if (!resolved) {
        ctx.log.warning(LogMessages.locationNotFound(input.jobLocation));
        return;
    }

    const filters = {
        daysOld: DATE_POSTED_DAYS[input.jobDatePosted],
        easyApply: input.easyApply,
        remoteOnly: input.remoteOnly,
        minRating: input.minRating,
        employerSizes: input.employerSizes,
        jobTypes: input.jobTypes,
        urlParams: input.urlParams,
    };

    for (const query of queries) {
        const target = input.jobsPerQuery;
        ctx.log.info(LogMessages.jobSearchStart(query, resolved.label, target));

        const keywordVariants = expandJobKeywords(
            query,
            { title: input.jobTitle, company: input.jobCompany, location: input.jobLocation },
            target,
        );

        const seen = new Set<string>(input.excludeJobIds);
        let pushedForQuery = 0;

        for (const kw of keywordVariants) {
            if (pushedForQuery >= target) break;

            let pageNumber = 1;
            let pageCursor: string | null = null;

            while (pushedForQuery < target && pageNumber <= input.maxPagesPerQuery) {
                let page;
                try {
                    page = await client.searchJobsPage({
                        keyword: kw,
                        locationId: resolved.locationId,
                        locationType: resolved.locationType,
                        pageNumber,
                        pageCursor,
                        filters,
                        sortBy: input.jobSort,
                        excludeJobIds: [...seen],
                        searchQuery: query || kw || null,
                        searchLocation: resolved.label,
                        includeRaw: input.includeRaw,
                    });
                } catch {
                    ctx.log.warning(LogMessages.jobSearchPaused);
                    break;
                }

                ctx.log.info(LogMessages.jobSearchPage(query || kw, pageNumber, page.listings.length));
                if (!page.listings.length) break;

                for (const listing of page.listings) {
                    if (pushedForQuery >= target) break;

                    const pushed = await pushJobListing(
                        listing,
                        input,
                        client,
                        ctx,
                        seen,
                        {
                            searchQuery: query || kw || null,
                            searchLocation: resolved.label,
                            totalJobsCount: page.totalJobsCount,
                        },
                        pushedForQuery + 1,
                    );

                    if (pushed) pushedForQuery += 1;
                }

                if (!page.hasMore) break;
                pageNumber += 1;
                pageCursor = page.nextCursor;
            }

            if (pushedForQuery >= target) break;
        }

        total += pushedForQuery;
        ctx.log.info(LogMessages.jobSearchComplete(query, pushedForQuery));
    }

    ctx.log.info(LogMessages.jobRunComplete(total));
}
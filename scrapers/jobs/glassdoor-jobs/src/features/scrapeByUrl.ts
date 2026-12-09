import { DATE_POSTED_DAYS, jobListingToRecord, mapLocationType, mergeJobDetail } from '../parsers/job.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import type { GlassdoorClient } from '../utils/glassdoorClient.js';
import { isGlassdoorUrl, isJobDetailUrl, isSearchUrl, parseGlassdoorUrl } from '../utils/url.js';
import { pushJobListing } from './jobPipeline.js';

export async function runScrapeByUrl(input: NormalizedInput, client: GlassdoorClient, ctx: RunContext): Promise<void> {
    let total = 0;
    const filters = {
        daysOld: DATE_POSTED_DAYS[input.jobDatePosted],
        easyApply: input.easyApply,
        remoteOnly: input.remoteOnly,
        minRating: input.minRating,
        employerSizes: input.employerSizes,
        jobTypes: input.jobTypes,
        urlParams: input.urlParams,
    };

    for (const url of input.scrapeUrls) {
        if (!isGlassdoorUrl(url)) {
            ctx.log.warning(LogMessages.urlSkipped);
            continue;
        }

        if (isJobDetailUrl(url)) {
            const parsed = parseGlassdoorUrl(url);
            if (!parsed.jobId) {
                ctx.log.warning(LogMessages.urlJobNotFound);
                continue;
            }

            const detail = await client.fetchJobDetail(parsed.jobId);
            let record = jobListingToRecord(
                {
                    jobview: {
                        header: { jobTitleText: detail?.title, employerNameFromSearch: detail?.company, locationName: detail?.location },
                        job: { listingId: parsed.jobId, description: detail?.descriptionHtml },
                    },
                },
                { sourceUrl: url, includeRaw: input.includeRaw, descriptionOverride: detail?.descriptionHtml ?? null },
            );

            if (record && detail) {
                record = mergeJobDetail(record, detail);
                await ctx.pushData(record);
                total += 1;
            }
            continue;
        }

        if (isSearchUrl(url)) {
            const parsed = parseGlassdoorUrl(url);
            const keyword = parsed.keyword ?? '';
            const locationLabel = parsed.location ?? input.jobLocation;
            let locationId = parsed.locationId;
            let locationType = parsed.locationType ? mapLocationType(parsed.locationType) : null;

            if (!locationId || !locationType) {
                const resolved = await client.resolveLocation(locationLabel, input.remoteOnly);
                if (!resolved) {
                    ctx.log.warning(LogMessages.urlLocationNotFound);
                    continue;
                }
                locationId = resolved.locationId;
                locationType = resolved.locationType;
            }

            const target = input.jobsPerQuery;
            const seen = new Set<string>();
            let pushed = 0;
            let pageNumber = 1;
            let pageCursor: string | null = null;

            while (pushed < target && pageNumber <= input.maxPagesPerQuery) {
                let page;
                try {
                    page = await client.searchJobsPage({
                        keyword,
                        locationId,
                        locationType,
                        pageNumber,
                        pageCursor,
                        filters,
                        sortBy: input.jobSort,
                        excludeJobIds: [...seen],
                        searchQuery: keyword,
                        searchLocation: locationLabel,
                        sourceUrl: url,
                        includeRaw: input.includeRaw,
                    });
                } catch {
                    ctx.log.warning(LogMessages.jobSearchPaused);
                    break;
                }

                if (!page.listings.length) break;

                for (const listing of page.listings) {
                    if (pushed >= target) break;

                    const record = await pushJobListing(
                        listing,
                        input,
                        client,
                        ctx,
                        seen,
                        {
                            searchQuery: keyword,
                            searchLocation: locationLabel,
                            totalJobsCount: page.totalJobsCount,
                            sourceUrl: url,
                        },
                        pushed + 1,
                    );

                    if (record) pushed += 1;
                }

                if (!page.hasMore) break;
                pageNumber += 1;
                pageCursor = page.nextCursor;
            }

            total += pushed;
            continue;
        }

        ctx.log.warning(LogMessages.urlUnsupported);
    }

    ctx.log.info(LogMessages.urlImportComplete(total));
}
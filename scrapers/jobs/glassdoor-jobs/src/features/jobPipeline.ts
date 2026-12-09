import { jobListingToRecord, mergeJobDetail } from '../parsers/job.js';
import type { JobRecord, NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import type { GlassdoorClient } from '../utils/glassdoorClient.js';

export interface JobListingContext {
    searchQuery: string | null;
    searchLocation: string | null;
    totalJobsCount?: number | null;
    sourceUrl?: string | null;
    positionOffset?: number;
}

/** Map one listing, optionally enrich, and stream to dataset — no batch buffer. */
export async function pushJobListing(
    listing: Record<string, unknown>,
    input: NormalizedInput,
    client: GlassdoorClient,
    ctx: RunContext,
    seen: Set<string>,
    context: JobListingContext,
    position: number,
): Promise<JobRecord | null> {
    const record = jobListingToRecord(listing, {
        includeRaw: input.includeRaw,
        searchQuery: context.searchQuery,
        searchLocation: context.searchLocation,
        totalJobsCount: context.totalJobsCount ?? null,
        sourceUrl: context.sourceUrl ?? null,
        position,
    });

    if (!record || seen.has(record.jobId)) return null;

    if (input.minRating != null && record.companyRating != null && record.companyRating < input.minRating) {
        return null;
    }

    seen.add(record.jobId);
    let output: JobRecord = record;

    if (input.fetchJobDetails && !output.descriptionHtml) {
        const detail = await client.fetchJobDetail(output.jobId);
        if (detail?.descriptionHtml) {
            output = mergeJobDetail(output, detail);
        } else {
            ctx.log.warning(LogMessages.jobListingUnavailable(output.title));
        }
    }

    await ctx.pushData(output);
    return output;
}
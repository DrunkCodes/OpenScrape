/**
 * Scrape-by-URL feature: explicit Himalayas job links become full rows.
 * Links resolve through the live feed (company search + slug match), so
 * every reachable URL is exported with full details; failures are logged
 * per URL and never stop the run.
 */

import type { NormalizedInput, RunContext } from '../types.js';
import type { RunState } from '../utils/runState.js';
import { normalizeJobUrl, type HimalayasApiJob, type HimalayasClient } from '../utils/himalayasClient.js';
import { enrichRecordWithDetails, mapApiJobToRecord } from '../utils/himalayasMappers.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';

/** Search pages inspected per URL before giving up. */
const MAX_LOOKUP_PAGES = 5;

async function resolveByCompany(
    client: HimalayasClient,
    companySlug: string,
    jobSlug: string,
): Promise<HimalayasApiJob | null> {
    for (let page = 1; page <= MAX_LOOKUP_PAGES; page += 1) {
        const data = await client.searchJobs({ company: companySlug, page });
        const jobs = Array.isArray(data.jobs) ? data.jobs : [];
        if (!jobs.length) return null;
        const hit = jobs.find((job) => {
            const guid = String(job.guid ?? '').toLowerCase();
            return guid.includes(`/jobs/${jobSlug}`);
        });
        if (hit) return hit;
        if (jobs.length < client.pageSize) return null;
    }
    return null;
}

async function resolveByKeyword(
    client: HimalayasClient,
    jobSlug: string,
): Promise<HimalayasApiJob | null> {
    const query = jobSlug.replace(/-/g, ' ').trim();
    if (!query) return null;
    const data = await client.searchJobs({ q: query, page: 1 });
    const jobs = Array.isArray(data.jobs) ? data.jobs : [];
    if (!jobs.length) return null;
    return (
        jobs.find((job) => String(job.guid ?? '').toLowerCase().includes(`/jobs/${jobSlug}`)) ?? jobs[0]
    );
}

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: HimalayasClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    for (const rawUrl of input.jobUrls) {
        if (!state.canContinue()) return;
        const { jobId, companySlug, jobUrl } = normalizeJobUrl(rawUrl);
        const dedupeKey = `job:${jobId || jobUrl}`;
        if (state.isDuplicate(dedupeKey)) continue;

        try {
            let found: HimalayasApiJob | null = null;
            const slugMatch = jobUrl.match(/\/jobs\/([^/?#]+)/i);
            const jobSlug = slugMatch?.[1]?.toLowerCase() ?? '';

            if (companySlug && jobSlug) {
                found = await resolveByCompany(client, companySlug, jobSlug);
            }
            if (!found && jobSlug) {
                found = await resolveByKeyword(client, jobSlug);
            }
            if (!found) {
                ctx.log.warning('Skipping this URL: the item could not be found. It may be unavailable.');
                continue;
            }

            const record = mapApiJobToRecord(found, {
                featureType: 'scrape_by_url',
                source: 'himalayas_url',
            });
            if (!record.jobUrl) record.jobUrl = jobUrl;
            enrichRecordWithDetails(record, found);
            await ctx.pushData(record, dedupeKey);
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            ctx.log.warning(`Skipping this URL: ${safeErrorMessage(error)}`);
        }
    }
}

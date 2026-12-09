/**
 * Scrape-by-URL feature: explicit job and company URLs as their own rows.
 */

import type { NormalizedInput, RunContext } from '../types.js';
import { emptyJobRecord } from '../types.js';
import type { RunState } from '../utils/runState.js';
import { companyToRecord, isRemoteLocation } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import {
    companyUrlForSlug,
    htmlToText,
    jobUrlForId,
    parseCompanySlugFromUrl,
    parseJobIdFromUrl,
    type WorkAtAStartupClient,
} from '../utils/workAtAStartupClient.js';
import { mapWithConcurrency, sleep } from '../utils/concurrency.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';

const URL_CONCURRENCY = 3;

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: WorkAtAStartupClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    if (!input.enableScrapeByUrl) return;
    const jobIds = input.jobUrls
        .map((u) => parseJobIdFromUrl(u))
        .filter((id): id is string => id !== null);
    const slugs = input.companyUrls
        .map((u) => parseCompanySlugFromUrl(u))
        .filter((s): s is string => s !== null);

    if (!jobIds.length && !slugs.length) return;
    ctx.log.info(LogMessages.scrapeStart(jobIds.length, slugs.length));

    await mapWithConcurrency(jobIds, URL_CONCURRENCY, async (jobId) => {
        if (!state.canContinue()) return;
        const dedupeKey = `job:${jobId}`;
        if (state.isDuplicate(dedupeKey)) return;
        try {
            const { job, company } = await client.getJobDetail(jobId);
            const record = emptyJobRecord();
            record.featureType = 'scrape_by_url';
            record.jobId = String(job.id);
            record.title = job.title ?? null;
            record.companyName = company?.name ?? null;
            record.companySlug = company?.slug ?? null;
            record.companyBatch = company?.batch ?? null;
            record.companyTagline = company?.description ?? null;
            record.companyProfileUrl = company?.slug ? companyUrlForSlug(company.slug) : null;
            record.jobUrl = jobUrlForId(job.id);
            record.location = job.location ?? null;
            record.remote = job.location ? isRemoteLocation(job.location) : null;
            record.jobType = job.jobType ?? null;
            record.salaryRange = job.salaryRange ?? null;
            record.salary = job.salaryRange ?? null;
            record.equityRange = job.equityRange ?? null;
            record.sponsorsVisa = job.sponsorsVisa ?? null;
            record.minExperience = job.minExperience ?? null;
            record.description = htmlToText(job.descriptionHtml);
            record.detailsFetched = true;
            record.source = 'direct_url';
            record.scrapedAt = new Date().toISOString();
            const cont = await ctx.pushData(record, dedupeKey);
            if (cont === false) throw new SpendingLimitReachedError();
            await sleep(250 + Math.floor(Math.random() * 400));
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            ctx.log.warning(`${LogMessages.jobUrlSkipped} (${safeErrorMessage(error)})`);
        }
    });

    await mapWithConcurrency(slugs, URL_CONCURRENCY, async (slug) => {
        if (!state.canContinue()) return;
        const dedupeKey = `company:${slug.toLowerCase()}`;
        if (state.isDuplicate(dedupeKey)) return;
        try {
            const { company } = await client.getCompany(slug);
            const record = companyToRecord(company, {
                featureType: 'scrape_by_url',
                source: 'direct_url',
                withLeadDetails: true,
            });
            const cont = await ctx.pushData(record, dedupeKey);
            if (cont === false) throw new SpendingLimitReachedError();
            await sleep(250 + Math.floor(Math.random() * 400));
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            ctx.log.warning(`${LogMessages.companyUrlSkipped} (${safeErrorMessage(error)})`);
        }
    });
}

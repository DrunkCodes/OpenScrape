import { runCompanyJobs } from './features/companyJobs.js';
import { runJobs } from './features/jobs.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { normalizeInput } from './normalizeInput.js';
import type { ActorInput, DatasetRecord, NormalizedInput, RunActorResult, RunContext } from './types.js';
import { formatEnabledFeatures, LogMessages } from './utils/actorLog.js';
import { JobRunState } from './utils/runState.js';
import { prepareRecordForStream } from './utils/streamOutput.js';
import type { ZipRecruiterClient } from './utils/ziprecruiterClient.js';
import { sendWebhook } from './utils/webhook.js';

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = ['job_search'];
    if (input.enableCompanyJobs) features.push('company_jobs');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    return features;
}

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

function shouldRunJobSearch(input: NormalizedInput): boolean {
    return Boolean(input.jobKeywords.length || input.jobTitle || input.jobCompany);
}

export function validateInput(input: NormalizedInput): void {
    const runSearch = shouldRunJobSearch(input);
    const runCompany = input.enableCompanyJobs && input.companyNames.length > 0;
    const runUrls = input.enableScrapeByUrl && input.scrapeUrls.length > 0;

    if (!runSearch && !runCompany && !runUrls) {
        throw new Error(
            'Add job keywords/title/company for search, enable company jobs with company names, or enable import from URL with URLs.',
        );
    }

    if (runSearch && !input.jobKeywords.length && !input.jobTitle && !input.jobCompany) {
        throw new Error('Job search needs at least one keyword, title, or company filter.');
    }

    if (input.enableCompanyJobs && !input.companyNames.length) {
        throw new Error('Company jobs is enabled but companyNames is empty.');
    }

    if (input.enableScrapeByUrl && !input.scrapeUrls.length) {
        throw new Error('Import from URL is enabled but scrapeUrls is empty.');
    }

    if (input.salaryMin !== null && input.salaryMax !== null && input.salaryMin > input.salaryMax) {
        throw new Error('salaryMin cannot be greater than salaryMax.');
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: ZipRecruiterClient,
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunContext['log'],
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const state = new JobRunState();

    const enabled = getEnabledFeatures(input);
    log.info(`Active modes: ${formatEnabledFeatures(enabled)}`);
    log.info(LogMessages.streamingOutput);

    if (shouldRunJobSearch(input)) {
        const queries = input.jobKeywords.length ? input.jobKeywords : [''];
        log.info(LogMessages.runStart(queries.length, input.jobLocation));
    }

    if (input.webhookUrl) {
        log.info(LogMessages.webhookEnabled(input.webhookFormat));
    }

    const ctx: RunContext = {
        pushData: async (record) => {
            const output = prepareRecordForStream(record, input.includeRaw);
            const shouldContinue = await pushData(output);
            if (shouldContinue && input.webhookUrl) {
                void sendWebhook(output, input.webhookUrl, input.webhookFormat, log.warning);
            }
            if (!shouldContinue) {
                const newlyReached = await state.markSpendingLimitReached();
                if (newlyReached) log.info(LogMessages.spendingLimitReached);
            }
            return shouldContinue;
        },
        log,
    };

    if (shouldRunJobSearch(input)) await runJobs(input, client, ctx, state);
    if (input.enableCompanyJobs && !(await state.isSpendingLimitReached())) {
        await runCompanyJobs(input, client, ctx, state);
    }
    if (input.enableScrapeByUrl && !(await state.isSpendingLimitReached())) {
        await runScrapeByUrl(input, client, ctx, state);
    }

    const totalPushed = await state.getTotalPushed();
    log.info(LogMessages.jobRunComplete(totalPushed));

    return {
        spendingLimitReached: await state.isSpendingLimitReached(),
        totalPushed,
    };
}
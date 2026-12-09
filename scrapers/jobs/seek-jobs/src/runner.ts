import { runCompanyJobs } from './features/companyJobs.js';
import { runJobs } from './features/jobs.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { normalizeInput } from './normalizeInput.js';
import type { ActorInput, DatasetRecord, NormalizedInput, RunContext } from './types.js';
import { formatEnabledFeatures, LogMessages } from './utils/actorLog.js';
import type { SeekClient } from './utils/seekClient.js';
import { JobRunState } from './utils/runState.js';
import { prepareRecordForStream } from './utils/streamOutput.js';
import { sendWebhook } from './utils/webhook.js';

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableJobSearch) features.push('job_search');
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

export function validateInput(input: NormalizedInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox.');
    }

    if (input.enableJobSearch && !input.jobKeywords.length && !input.jobTitle && !input.jobCompany) {
        throw new Error('Job search is enabled but no keywords, title, or company filter is set.');
    }

    if (input.enableCompanyJobs && !input.companyNames.length) {
        throw new Error('Company jobs is enabled but companyNames is empty.');
    }

    if (input.enableScrapeByUrl && !input.jobUrls.length) {
        throw new Error('Job links is enabled but jobUrls is empty.');
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: SeekClient,
    pushData: (record: DatasetRecord) => Promise<void>,
    log: RunContext['log'],
): Promise<void> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const enabled = getEnabledFeatures(input);
    log.info(`Active modes: ${formatEnabledFeatures(enabled)}`);
    log.info(`Market: ${input.site.label}`);
    log.info(LogMessages.streamingOutput);

    if (input.enableJobSearch) {
        const queries = input.jobKeywords.length ? input.jobKeywords : [''];
        log.info(LogMessages.runStart(queries.length, input.jobLocation));
    }

    if (input.webhookUrl) {
        log.info(LogMessages.webhookEnabled(input.webhookFormat));
    }

    const ctx: RunContext = {
        pushData: async (record) => {
            const output = prepareRecordForStream(record, input.includeRaw);
            await pushData(output);
            if (input.webhookUrl) {
                await sendWebhook(output, input.webhookUrl, input.webhookFormat, log.warning);
            }
        },
        log,
    };

    const state = new JobRunState();

    if (input.enableJobSearch) await runJobs(input, client, ctx, state);
    if (input.enableCompanyJobs) await runCompanyJobs(input, client, ctx, state);
    if (input.enableScrapeByUrl) await runScrapeByUrl(input, client, ctx, state);

    log.info(LogMessages.jobRunComplete(state.totalPushed));
}
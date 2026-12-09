import { runCareers } from './features/careers.js';
import { runSearch } from './features/search.js';
import { normalizeInput } from './normalizeInput.js';
import type { ActorInput, DatasetRecord, NormalizedInput, PushDataFn, RunActorResult, RunContext } from './types.js';
import type { CareersClient } from './utils/careersClient.js';
import { LogMessages } from './utils/actorLog.js';
import type { JobsClient } from './utils/jobsClient.js';
import { isSpendingLimitReached, wasDatasetItemPushed } from './utils/spendingLimit.js';
import { SearchRunState } from './utils/searchState.js';
import { sendWebhook } from './utils/webhook.js';

export interface ActorClients {
    jobs: JobsClient;
    careers?: CareersClient;
}

const FEATURE_LABELS: Record<string, string> = {
    google_jobs: 'Google Jobs search',
    google_careers: 'Google Careers',
};

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableJobSearch) features.push('google_jobs');
    if (input.enableGoogleCareers) features.push('google_careers');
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
        throw new Error('No features enabled. Enable Google Jobs search and/or Google Careers to run the actor.');
    }

    const needsTasks = input.enableJobSearch || input.enableGoogleCareers;
    if (needsTasks && !input.searchTasks.length) {
        throw new Error('A feature is enabled but no search keywords are set. Add at least one job keyword, title, or company.');
    }

    if (input.enableJobSearch && !input.jobKeywords.length && !input.jobTitle && !input.jobCompany) {
        throw new Error('Google Jobs search is enabled but no keywords, title, or company filter is set.');
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

async function pushRecord(
    record: DatasetRecord,
    input: NormalizedInput,
    runState: SearchRunState,
    pushData: PushDataFn,
    log: RunContext['log'],
): Promise<boolean> {
    if (await runState.isSpendingLimitReached()) return true;
    if (!(await runState.canContinue(input.maxItems))) return false;
    if (!(await runState.willAccept(record))) return false;

    const position = (await runState.getTotalPushed()) + 1;
    const chargeResult = await pushData({ ...record, position });

    if (wasDatasetItemPushed(chargeResult)) {
        await runState.recordPush(record);
        if (input.webhookUrl) {
            await sendWebhook(record, input.webhookUrl, input.webhookFormat, log.warning);
        }
    }

    if (isSpendingLimitReached(chargeResult)) {
        await runState.setSpendingLimitReached();
        log.info(LogMessages.spendingLimitReached);
        return true;
    }

    return false;
}

export async function runActor(
    rawInput: ActorInput,
    clients: ActorClients,
    pushData: PushDataFn,
    log: RunContext['log'],
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const enabled = getEnabledFeatures(input);
    log.info(`Active modes: ${enabled.map((f) => FEATURE_LABELS[f] ?? f).join(', ')}`);
    log.info(LogMessages.streamingOutput);

    if (input.enableJobSearch) {
        const keywords = input.jobKeywords.length ? input.jobKeywords : [input.jobTitle || input.jobCompany || 'jobs'];
        log.info(LogMessages.runStart(keywords.length, input.jobLocation));
    }

    if (input.enableGoogleCareers) {
        log.info(LogMessages.careersRunStart(input.searchTasks.length));
    }

    if (input.enableJobSearch) {
        log.info('Collecting employer apply links from each listing.');
    }

    if (input.webhookUrl) {
        log.info(LogMessages.webhookEnabled);
    }

    const runState = new SearchRunState();
    const ctx: RunContext = {
        runState,
        pushData: (record) => pushRecord(record, input, runState, pushData, log),
        log,
    };

    if (input.enableJobSearch) await runSearch(input, clients.jobs, ctx);
    if (input.enableGoogleCareers) {
        if (!clients.careers) {
            throw new Error('Google Careers is enabled but could not be started. Please try again or contact support.');
        }
        if (!(await runState.isSpendingLimitReached())) {
            await runCareers(input, clients.careers, ctx);
        }
    }

    return {
        spendingLimitReached: await runState.isSpendingLimitReached(),
        totalPushed: await runState.getTotalPushed(),
    };
}
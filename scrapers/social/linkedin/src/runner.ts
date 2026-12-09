import type { ActorInput, DatasetRecord, RunContext, RunSummary } from './types.js';
import { normalizeInput } from './normalizeInput.js';
import { runJobs } from './features/jobs.js';
import { runProfiles } from './features/profiles.js';
import { runCompanies } from './features/companies.js';
import { runPosts } from './features/posts.js';
import type { LinkedInClient } from './utils/linkedinClient.js';
import type { SerpClient } from './utils/serp.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';

export function getEnabledFeatures(input: ActorInput): string[] {
    const features: string[] = [];
    if (input.enableJobs !== false) features.push('jobs');
    if (input.enableProfiles) features.push('people');
    if (input.enableCompanies) features.push('companies');
    if (input.enablePosts) features.push('posts');
    return features;
}

export function validateInput(input: ReturnType<typeof normalizeInput>): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox.');
    }

    if (input.enableProfiles) {
        if (input.profileSearchMode === 'url' && !input.profileUrls.length) {
            throw new Error('People Search is enabled in URL mode but profile URLs/handles are empty.');
        }
        if (input.profileSearchMode === 'keyword' && !input.profileKeywords.length) {
            throw new Error('People Search is enabled in keyword mode but keywords are empty.');
        }
    }

    if (input.enableCompanies) {
        if (input.companySearchMode === 'url' && !input.companyUrls.length) {
            throw new Error('Companies is enabled in URL mode but company URLs/names are empty.');
        }
        if (input.companySearchMode === 'keyword' && !input.companyKeywords.length) {
            throw new Error('Companies is enabled in keyword mode but keywords are empty.');
        }
    }

    if (input.enablePosts) {
        if (input.postSearchMode === 'url' && !input.postUrls.length) {
            throw new Error('Posts is enabled in URL mode but post URLs are empty.');
        }
        if (input.postSearchMode === 'profile' && !input.activityProfiles.length) {
            throw new Error('Posts is enabled in profile mode but profile URLs are empty.');
        }
        if (input.postSearchMode === 'keyword' && !input.postKeywords.length) {
            throw new Error('Posts is enabled in keyword mode but keywords are empty.');
        }
    }
}

/** Outer push callback: return `false` when PPE budget is exhausted after a write. */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export async function runActor(
    rawInput: ActorInput,
    client: LinkedInClient,
    serp: SerpClient,
    pushData: PushDataFn,
    log: RunContext['log'],
): Promise<RunSummary> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const enabled = getEnabledFeatures(input);
    log.info(`Enabled features: ${enabled.join(', ')}`);

    let spendingLimitReached = false;

    const ctx: RunContext = {
        pushData: async (record) => {
            if (spendingLimitReached) {
                throw new SpendingLimitReachedError();
            }
            const canContinue = await pushData(record);
            if (canContinue === false) {
                spendingLimitReached = true;
                log.info(
                    'User spending limit reached — stopping further collection to avoid unpaid work.',
                );
                throw new SpendingLimitReachedError();
            }
            return canContinue;
        },
        log,
    };

    const runFeature = async (fn: () => Promise<void>): Promise<void> => {
        if (spendingLimitReached) return;
        try {
            await fn();
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) {
                spendingLimitReached = true;
                return;
            }
            throw error;
        }
    };

    if (input.enableJobs) await runFeature(() => runJobs(input, client, ctx));
    if (input.enableProfiles) await runFeature(() => runProfiles(input, client, serp, ctx));
    if (input.enableCompanies) await runFeature(() => runCompanies(input, client, serp, ctx));
    if (input.enablePosts) await runFeature(() => runPosts(input, client, serp, ctx));

    return { enabledFeatures: enabled, spendingLimitReached };
}

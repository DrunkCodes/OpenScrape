import type { ActorInput, DatasetRecord, PaywallInfo, RunActorResult, RunContext } from './types.js';
import type { JobserveClient } from './utils/jobserveClient.js';
import { normalizeInput } from './normalizeInput.js';
import { DEFAULT_RUN_MAX_ITEMS } from './normalizeInput.js';
import { RunState } from './utils/runState.js';
import { runJobSearch } from './features/jobSearch.js';
import { runJobDetails } from './features/jobDetails.js';
import { runCompanyJobs } from './features/companyJobs.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { LogMessages } from './utils/actorLog.js';
import { applyFreeTier, FREE_TIER_MAX_ITEMS } from './utils/paywall.js';
import { sendWebhook } from './utils/webhook.js';
import { KEYWORD_CONCURRENCY } from './utils/concurrency.js';

const JOB_ID_RE = /^[A-F0-9]{10,}$/i;
const JOB_URL_RE = /jobserve\.com/i;

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

export function marketForCountry(country: string | undefined): string {
    return (country ?? 'GB').toUpperCase() === 'US' ? 'us/en' : 'gb/en';
}

export function validateInput(input: ActorInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox (Job Search, Job Details, Company Jobs, or Scrape By URL).');
    }

    if (input.enableJobSearch) {
        const keywords = input.jobKeywords?.length
            ? input.jobKeywords
            : input.jobKeyword?.trim()
              ? [input.jobKeyword.trim()]
              : [];
        if (!keywords.length && !input.jobTitle?.trim()) {
            throw new Error('Job Search is enabled but jobKeywords and jobTitle are both empty. Add at least one keyword, e.g. "python developer".');
        }
    }

    if (input.enableJobDetails && !input.jobIds?.length && !input.jobUrls?.length) {
        throw new Error('Job Details is enabled but jobIds and jobUrls are both empty.');
    }

    if (input.enableJobDetails && input.jobIds?.length) {
        for (const id of input.jobIds) {
            if (!JOB_ID_RE.test(id.trim())) {
                throw new Error(`Invalid JobServe job ID: ${id}`);
            }
        }
    }

    if (input.enableCompanyJobs && !input.companyNames?.length) {
        throw new Error('Company Jobs is enabled but companyNames is empty.');
    }

    if (input.enableScrapeByUrl) {
        const urls = input.scrapeUrls ?? [];
        if (!urls.length) {
            throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
        }
        for (const url of urls) {
            if (!JOB_URL_RE.test(url)) {
                throw new Error(`Invalid JobServe URL: ${url}`);
            }
        }
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export function getEnabledFeatures(input: ActorInput): string[] {
    const features: string[] = [];
    if (input.enableJobSearch) features.push('job_search');
    if (input.enableJobDetails) features.push('job_details');
    if (input.enableCompanyJobs) features.push('company_jobs');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    return features;
}

export async function runActor(
    rawInput: ActorInput,
    client: JobserveClient,
    /** Returns false when user spending limit (or hard stop) is reached. */
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunContext['log'],
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // ── Free-tier paywall: evaluate before any data collection ──
    // Run volume is controlled per feature section; this is only a safety
    // ceiling (the free-tier cap still clamps it for non-paying users).
    const paywallApplied = applyFreeTier(DEFAULT_RUN_MAX_ITEMS);
    const maxItems = paywallApplied.effectiveMaxItems;
    const state = new RunState();

    const paywall: PaywallInfo = {
        detected: paywallApplied.detected,
        isPaying: paywallApplied.isPaying,
        pricingTier: paywallApplied.pricingTier,
        limited: paywallApplied.limited,
        blocked: paywallApplied.blocked,
        freeTierMaxItems: paywallApplied.freeTierMaxItems,
    };

    if (paywallApplied.detected) {
        if (paywallApplied.isPaying) {
            log.info('Paying user — full output.');
        } else if (paywallApplied.blocked) {
            log.warning('This Actor requires a paid Apify plan. Upgrade your plan to access live JobServe job data.');
        } else if (paywallApplied.limited) {
            log.warning(`Free tier active — results capped at ${paywallApplied.freeTierMaxItems ?? FREE_TIER_MAX_ITEMS}. Upgrade to a paid Apify plan for unlimited job data exports.`);
        }
    }

    // Blocked free user (FREE_TIER_MODE=block): return an empty summary immediately.
    if (paywallApplied.blocked) {
        return { totalPushed: 0, spendingLimitReached: false, paywall };
    }

    const enabled = getEnabledFeatures(input);
    const market = marketForCountry(input.country);
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(LogMessages.region((input.country ?? 'GB').toUpperCase()));
    log.info(LogMessages.parallelMode(KEYWORD_CONCURRENCY));
    if (input.webhookUrl) {
        log.info(LogMessages.webhookOn(input.webhookFormat ?? 'json'));
    }

    const ctx: RunContext = {
        /**
         * Returns false only when the run must stop (spending limit / max items).
         * Duplicate keys return true (skip write, keep going).
         */
        pushData: async (record, dedupeKey) => {
            const slot = await state.claimSlot(maxItems, dedupeKey);
            if (slot === 'stop') return false;
            if (slot === 'skip') return true;

            const shouldContinue = await pushData(record);

            if (shouldContinue && input.webhookUrl) {
                // Fire-and-forget so parallel workers are not blocked on webhook latency
                void sendWebhook(record, input.webhookUrl, input.webhookFormat ?? 'json', log.warning);
            }

            if (!shouldContinue) {
                await state.requestStop();
                log.info(LogMessages.spendingLimitReached);
                return false;
            }

            return state.canContinue(maxItems);
        },
        log,
    };

    // Establish a session once; all features reuse it.
    await client.warmUp();

    if (input.enableJobSearch && (await state.canContinue(maxItems))) {
        await runJobSearch(input, client, market, ctx, state, maxItems);
    }
    if (input.enableJobDetails && (await state.canContinue(maxItems))) {
        await runJobDetails(input, client, market, ctx, state, maxItems);
    }
    if (input.enableCompanyJobs && (await state.canContinue(maxItems))) {
        await runCompanyJobs(input, client, market, ctx, state, maxItems);
    }
    if (input.enableScrapeByUrl && (await state.canContinue(maxItems))) {
        await runScrapeByUrl(input, client, market, ctx, state, maxItems);
    }

    const totalPushed = await state.getTotalPushed();
    log.info(LogMessages.runComplete(totalPushed));

    // The run stop signal is only set by a spending-limit callback; hitting
    // maxItems (user-requested cap or free-tier cap) is a normal completion.
    const stoppedByLimit = await state.getShouldStop();

    return {
        totalPushed,
        spendingLimitReached: stoppedByLimit,
        paywall,
    };
}

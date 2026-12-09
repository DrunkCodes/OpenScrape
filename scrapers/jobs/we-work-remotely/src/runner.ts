import { runJobSearch } from './features/jobSearch.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { normalizeInput, DEFAULT_RUN_MAX_ITEMS } from './normalizeInput.js';
import type { ActorInput, DatasetRecord, PaywallInfo, RunActorResult, RunContext } from './types.js';
import { formatEnabledFeatures, LogMessages } from './utils/actorLog.js';
import { KEYWORD_CONCURRENCY } from './utils/concurrency.js';
import { applyFreeTier, FREE_TIER_MAX_ITEMS } from './utils/paywall.js';
import { RunState } from './utils/runState.js';
import { sendWebhook } from './utils/webhook.js';
import type { WwrClient } from './utils/wwrClient.js';

const WWR_URL_RE = /weworkremotely\.com/i;

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

export function getEnabledFeatures(input: ActorInput): string[] {
    const features: string[] = [];
    if (input.enableJobSearch !== false) features.push('job_search');
    if (input.enableScrapeByUrl === true) features.push('scrape_by_url');
    return features;
}

export function validateInput(input: ActorInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox (Job search or Job links).');
    }

    if (input.enableJobSearch !== false && input.enableScrapeByUrl !== true) {
        const keywords = input.jobKeywords?.filter((k) => k.trim()) ?? [];
        const categories = input.jobCategories?.filter((c) => c.trim()) ?? [];
        if (!keywords.length && !categories.length && !(input.jobCompany?.trim()) && !(input.jobLocation?.trim())) {
            // Allow fully-empty search (means: latest programming jobs) — no throw.
        }
    }

    if (input.enableScrapeByUrl) {
        const urls = input.jobUrls ?? [];
        if (!urls.length) {
            throw new Error('Job links is enabled but jobUrls is empty.');
        }
        for (const url of urls) {
            if (!WWR_URL_RE.test(url) && !url.trim().startsWith('/')) {
                throw new Error(`Invalid We Work Remotely URL: ${url}`);
            }
        }
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: WwrClient,
    /** Returns false when user spending limit (or hard stop) is reached. */
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunContext['log'],
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // ── Free-tier paywall: evaluate before any data collection ──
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
            log.warning('This Actor requires a paid Apify plan. Upgrade your plan to access live We Work Remotely data.');
        } else if (paywallApplied.limited) {
            log.warning(`Free tier active — results capped at ${paywallApplied.freeTierMaxItems ?? FREE_TIER_MAX_ITEMS}. Upgrade to a paid Apify plan for unlimited remote job exports.`);
        }
    }

    if (paywallApplied.blocked) {
        return { totalPushed: 0, spendingLimitReached: false, paywall };
    }

    const enabled = getEnabledFeatures(input);
    log.info(`Active modes: ${formatEnabledFeatures(enabled)}`);
    log.info(LogMessages.streamingOutput);
    log.info(LogMessages.parallelMode(KEYWORD_CONCURRENCY));
    if (input.webhookUrl) {
        log.info(LogMessages.webhookEnabled);
    }

    const ctx: RunContext = {
        pushData: async (record, dedupeKey) => {
            const slot = await state.claimSlot(maxItems, dedupeKey);
            if (slot === 'stop') return false;
            if (slot === 'skip') return true;

            const shouldContinue = await pushData(record);

            if (shouldContinue && input.webhookUrl) {
                void sendWebhook(record, input.webhookUrl, input.webhookFormat, log.warning);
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

    await client.warmUp();

    if (input.enableJobSearch && (await state.canContinue(maxItems))) {
        await runJobSearch(input, client, ctx, state, maxItems);
    }
    if (input.enableScrapeByUrl && (await state.canContinue(maxItems))) {
        await runScrapeByUrl(input, client, ctx, state, maxItems);
    }

    const totalPushed = await state.getTotalPushed();
    log.info(LogMessages.runComplete(totalPushed));

    const stoppedByLimit = await state.getShouldStop();

    return {
        totalPushed,
        spendingLimitReached: stoppedByLimit,
        paywall,
    };
}

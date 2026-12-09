import type { ActorInput, DatasetRecord, RunActorResult, PaywallInfo, RunContext } from './types.js';
import type { YellowPagesClient } from './utils/yellowpagesClient.js';
import { normalizeInput, DEFAULT_RUN_MAX_ITEMS } from './normalizeInput.js';
import { RunState } from './utils/runState.js';
import { runBusinessSearch } from './features/businessSearch.js';
import { runBusinessDetails } from './features/businessDetails.js';
import { runBusinessReviews } from './features/businessReviews.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { LogMessages } from './utils/actorLog.js';
import { applyFreeTier, FREE_TIER_MAX_ITEMS } from './utils/paywall.js';
import { sendWebhook } from './utils/webhook.js';
import { SEARCH_CONCURRENCY } from './utils/concurrency.js';
import { isYellowPagesUrl } from './utils/mapping.js';

/** Input problems are safe to show verbatim — they are written by us. */
export class ValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ValidationError';
    }
}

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
    if (input.enableBusinessSearch !== false) features.push('business_search');
    if (input.enableBusinessDetails) features.push('business_details');
    if (input.enableReviews) features.push('business_reviews');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    return features;
}

export function validateInput(input: ActorInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new ValidationError('No features enabled. Turn on at least one feature checkbox (Business Search, Business Details, Reviews & Ratings, or Scrape By URL).');
    }

    if (input.enableBusinessSearch !== false) {
        if (!(input.searchTerms ?? []).length) {
            throw new ValidationError('Business Search is on but searchTerms is empty. Add at least one search term, e.g. "plumber" or "roofing contractor".');
        }
        if (!(input.searchLocations ?? []).length) {
            throw new ValidationError('Business Search is on but searchLocations is empty. Add at least one location, e.g. "New York, NY" or "Austin, TX".');
        }
    }

    if (input.enableBusinessDetails) {
        const urls = input.businessUrls ?? [];
        if (!urls.length) {
            throw new ValidationError('Business Details is on but businessUrls is empty. Add at least one YellowPages business URL.');
        }
        for (const url of urls) {
            if (!isYellowPagesUrl(url)) throw new ValidationError(`Invalid YellowPages business URL: ${url}`);
        }
    }

    if (input.enableReviews) {
        const urls = input.reviewBusinessUrls ?? [];
        if (!urls.length) {
            throw new ValidationError('Reviews & Ratings is on but reviewBusinessUrls is empty. Add at least one YellowPages business URL.');
        }
        for (const url of urls) {
            if (!isYellowPagesUrl(url)) throw new ValidationError(`Invalid YellowPages business URL: ${url}`);
        }
    }

    if (input.enableScrapeByUrl) {
        const urls = input.scrapeUrls ?? [];
        if (!urls.length) {
            throw new ValidationError('Scrape By URL is on but scrapeUrls is empty. Add at least one YellowPages URL.');
        }
        for (const url of urls) {
            if (!isYellowPagesUrl(url)) throw new ValidationError(`Invalid YellowPages URL: ${url}`);
        }
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new ValidationError('webhookUrl must be a valid http or https URL.');
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: YellowPagesClient,
    /** Returns false when the user's spending limit (or a hard stop) is reached. */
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
            log.warning('This Actor requires a paid Apify plan. Upgrade your plan to access live YellowPages business data.');
        } else if (paywallApplied.limited) {
            log.warning(`Free tier active — results are capped at ${paywallApplied.freeTierMaxItems ?? FREE_TIER_MAX_ITEMS} per run. Upgrade to a paid Apify plan for unlimited business leads.`);
        }
    }

    // Blocked free user (FREE_TIER_MODE=block): return an empty summary immediately.
    if (paywallApplied.blocked) {
        return { totalPushed: 0, spendingLimitReached: false, paywall };
    }

    const enabled = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(LogMessages.parallelMode(SEARCH_CONCURRENCY));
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
                const webhookUrl = input.webhookUrl;
                // Fire-and-forget so parallel workers are not blocked on webhook latency
                void sendWebhook(record, webhookUrl, input.webhookFormat ?? 'json', log.warning);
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

    if (input.enableBusinessSearch !== false && (await state.canContinue(maxItems))) {
        await runBusinessSearch(input, client, ctx, state, maxItems);
    }
    if (input.enableBusinessDetails && (await state.canContinue(maxItems))) {
        await runBusinessDetails(input, client, ctx, state, maxItems);
    }
    if (input.enableReviews && (await state.canContinue(maxItems))) {
        await runBusinessReviews(input, client, ctx, state, maxItems);
    }
    if (input.enableScrapeByUrl && (await state.canContinue(maxItems))) {
        await runScrapeByUrl(input, client, ctx, state, maxItems);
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

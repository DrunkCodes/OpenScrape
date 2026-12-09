import type {
    NormalizedInput,
    DatasetRecord,
    RunActorResult,
    PaywallInfo,
    RunContext,
    RunLogger,
    ActorInput,
} from './types.js';
import type { G2Client } from './utils/g2Client.js';
import { normalizeInput, DEFAULT_RUN_MAX_ITEMS } from './normalizeInput.js';
import { RunState } from './utils/runState.js';
import { runProductSearch } from './features/productSearch.js';
import { runCategoryBrowse } from './features/categoryBrowse.js';
import { runReviews } from './features/reviews.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { LogMessages } from './utils/actorLog.js';
import { applyFreeTier, FREE_TIER_MAX_ITEMS, paywallOutput } from './utils/paywall.js';
import { sendWebhook } from './utils/webhook.js';
import { TASK_CONCURRENCY } from './utils/concurrency.js';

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
    if (input.enableProductSearch !== false) features.push('product_search');
    if (input.enableCategoryBrowse === true) features.push('category_browse');
    if (input.enableReviews === true) features.push('reviews');
    if (input.enableScrapeByUrl === true) features.push('scrape_by_url');
    return features;
}

/**
 * Every enabled checkbox must carry the inputs it needs — one clear,
 * feature-level message each, so the fix is obvious in the Console.
 */
export function validateInput(input: NormalizedInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error(
            'No features enabled. Enable Product Search, Category Browse, Reviews, or Scrape By URL.',
        );
    }

    if (input.enableProductSearch && !input.searchTasks.length) {
        throw new Error(
            'Product Search is enabled but no keywords were provided. Add at least one row (e.g. "crm software"), or turn the feature off.',
        );
    }

    if (input.enableCategoryBrowse && !input.categories.length) {
        throw new Error(
            'Category Browse is enabled but no categories were provided. Add at least one category (e.g. "crm"), or turn the feature off.',
        );
    }

    if (input.enableReviews && !input.reviewProducts.length) {
        throw new Error(
            'Reviews is enabled but no products were provided. Add at least one product slug or URL (e.g. "asana"), or turn the feature off.',
        );
    }

    if (input.enableScrapeByUrl && !input.scrapeUrls.length) {
        throw new Error(
            'Scrape By URL is enabled but no URLs were provided. Add at least one G2 URL, or turn the feature off.',
        );
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: G2Client,
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunLogger,
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // ── Free-tier gate: applied BEFORE any collection work or charging ───────
    const paywall = applyFreeTier(input.maxItems ?? DEFAULT_RUN_MAX_ITEMS);
    input.maxItems = paywall.effectiveMaxItems;
    const paywallInfo: PaywallInfo = paywallOutput(paywall);

    if (paywall.detected) {
        if (paywall.isPaying) {
            log.info(LogMessages.paying);
        } else if (paywall.blocked) {
            log.warning(LogMessages.freeTierBlocked);
        } else if (paywall.limited) {
            log.warning(LogMessages.freeTierLimited(paywall.freeTierMaxItems ?? FREE_TIER_MAX_ITEMS));
        }
    } else {
        log.info('Local run detected — no platform caps applied.');
    }

    const base: RunActorResult = {
        totalPushed: 0,
        productsPushed: 0,
        reviewsPushed: 0,
        tasksRequested: input.searchTasks.length,
        tasksCompleted: 0,
        detailsEnabled: input.searchFetchFullDetails,
        errors: [],
        spendingLimitReached: false,
        paywall: paywallInfo,
    };

    // Blocked free user (FREE_TIER_MODE=block): stop before any work or charging.
    if (paywall.blocked) return base;

    const enabled = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(LogMessages.region(input.country));
    log.info(LogMessages.parallelMode(TASK_CONCURRENCY));
    if (input.webhookUrl) log.info(LogMessages.webhookOn(input.webhookFormat));
    log.info(
        `Max items: ${input.maxItems}` +
            (input.searchFetchFullDetails
                ? ' — full product details are on; every product is exported (adds a little extra time per record).'
                : ''),
    );

    const state = new RunState();
    const maxItems = input.maxItems ?? DEFAULT_RUN_MAX_ITEMS;
    const errors: string[] = [];

    const ctx: RunContext = {
        pushData: async (record, dedupeKey) => {
            const slot = await state.claimSlot(maxItems, dedupeKey);
            if (slot === 'stop') return false;
            if (slot === 'skip') return true;

            const shouldContinue = await pushData(record);

            if (shouldContinue) {
                if (record.featureType === 'reviews') base.reviewsPushed += 1;
                else base.productsPushed += 1;
            }

            if (shouldContinue && input.webhookUrl) {
                // Fire-and-forget so parallel workers are never blocked on delivery.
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

    // Establish the session once; all features reuse it.
    await client.warmUp();

    try {
        if (input.enableProductSearch && (await state.canContinue(maxItems))) {
            await runProductSearch(input, client, ctx, state, maxItems);
            if (await state.canContinue(maxItems)) base.tasksCompleted = input.searchTasks.length;
        }
        if (input.enableCategoryBrowse && (await state.canContinue(maxItems))) {
            await runCategoryBrowse(input, client, ctx, state, maxItems);
        }
        if (input.enableReviews && (await state.canContinue(maxItems))) {
            await runReviews(input, client, ctx, state, maxItems);
        }
        if (input.enableScrapeByUrl && (await state.canContinue(maxItems))) {
            await runScrapeByUrl(input, client, ctx, state, maxItems);
        }
    } catch {
        // Fixed user-facing sentence only — never the raw error.
        const message = 'Part of the run could not be completed. Try again shortly.';
        errors.push(message);
        log.error(message);
    }

    const totalPushed = await state.getTotalPushed();
    const stoppedByLimit = await state.getShouldStop();
    log.info(LogMessages.runComplete(totalPushed));

    return {
        ...base,
        totalPushed,
        errors,
        spendingLimitReached: stoppedByLimit,
    };
}



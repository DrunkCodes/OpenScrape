import type { ActorInput, DatasetRecord, PaywallInfo, RunActorResult, RunContext } from './types.js';
import type { BbbClient } from './utils/bbbClient.js';
import type { BbbBrowser } from './utils/bbbBrowser.js';
import { normalizeInput } from './normalizeInput.js';
import { RunState } from './utils/runState.js';
import { runBusinessSearch } from './features/businessSearch.js';
import { runBusinessDetails } from './features/businessDetails.js';
import { runReviewsComplaints } from './features/reviewsComplaints.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { LogMessages } from './utils/actorLog.js';
import { applyFreeTier, FREE_TIER_MAX_ITEMS } from './utils/paywall.js';
import { DEFAULT_RUN_MAX_ITEMS } from './normalizeInput.js';
import { sendWebhook } from './utils/webhook.js';
import { KEYWORD_CONCURRENCY } from './utils/concurrency.js';

const BBB_URL_RE = /^https?:\/\/([a-z0-9-]+\.)*bbb\.org(\/|$)/i;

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
    if (input.enableBusinessDetails === true) features.push('business_details');
    if (input.enableReviewsComplaints === true) features.push('reviews_complaints');
    if (input.enableScrapeByUrl === true) features.push('scrape_by_url');
    return features;
}

export function validateInput(input: ActorInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error(
            'No features enabled. Enable at least one feature checkbox (Business Search, Business Details, Reviews & Complaints, or Scrape By URL).',
        );
    }

    // Business Search: demo tasks are auto-filled only when no tasks are given.
    if (input.enableBusinessSearch !== false && Array.isArray(input.searchTasks) && input.searchTasks.length) {
        const valid = input.searchTasks.some((t) => (t.keyword ?? '').trim() && (t.location ?? '').trim());
        if (!valid) {
            throw new Error(
                'Business Search is enabled but every search task is missing a keyword or a location. Add at least one task with both, e.g. keyword "plumbers" and location "New York, NY".',
            );
        }
    }

    const profileUrls = (input.profileUrls ?? []).map((u) => u.trim()).filter(Boolean);

    if (input.enableBusinessDetails === true && !profileUrls.length) {
        throw new Error('Business Details is enabled but profileUrls is empty. Add at least one BBB business profile URL.');
    }

    if (input.enableReviewsComplaints === true && !profileUrls.length) {
        throw new Error('Reviews & Complaints is enabled but profileUrls is empty. Add at least one BBB business profile URL.');
    }

    if (input.enableScrapeByUrl === true) {
        const urls = (input.scrapeUrls ?? []).map((u) => u.trim()).filter(Boolean);
        if (!urls.length) {
            throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
        }
        for (const url of urls) {
            if (!BBB_URL_RE.test(url)) {
                throw new Error(`Invalid BBB URL: ${url}`);
            }
        }
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: BbbClient,
    browser: BbbBrowser,
    /** Returns false when the user's spending limit (or hard stop) is reached. */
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
            log.warning('This Actor requires a paid Apify plan. Upgrade your plan to access live BBB trust-directory data.');
        } else if (paywallApplied.limited) {
            log.warning(
                `Free tier active — results capped at ${paywallApplied.freeTierMaxItems ?? FREE_TIER_MAX_ITEMS}. Upgrade to a paid Apify plan for unlimited BBB data exports.`,
            );
        }
    }

    if (paywallApplied.blocked) {
        return { totalPushed: 0, spendingLimitReached: false, paywall };
    }

    const enabled = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(LogMessages.region(input.region));
    log.info(LogMessages.parallelMode(KEYWORD_CONCURRENCY));
    if (input.webhookUrl) log.info(LogMessages.webhookOn(input.webhookFormat));

    const ctx: RunContext = {
        /**
         * Reserve a slot before collection so parallel batches never overshoot
         * the item cap. Duplicate keys return 'skip'; a full run returns 'stop'.
         */
        claim: (dedupeKey) => state.claimSlot(maxItems, dedupeKey),
        /**
         * Stream one reserved record to the dataset. Returns false when the run
         * must stop (spending limit reached).
         */
        write: async (record) => {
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

    // Establish a session once; search reuses it. The browser session starts
    // only if a profile-based feature runs — and it is prepared in the
    // background so the challenge clearance overlaps the search work.
    await client.warmUp();
    const needsProfileSession =
        input.searchFetchFullDetails ||
        input.enableBusinessDetails ||
        input.enableReviewsComplaints ||
        input.enableScrapeByUrl;
    if (needsProfileSession) void browser.warmUp();

    if (input.enableBusinessSearch && (await state.canContinue(maxItems))) {
        await runBusinessSearch(input, client, browser, ctx, state, maxItems);
    }
    if (input.enableBusinessDetails && (await state.canContinue(maxItems))) {
        await runBusinessDetails(input, browser, ctx, state, maxItems);
    }
    if (input.enableReviewsComplaints && (await state.canContinue(maxItems))) {
        await runReviewsComplaints(input, browser, ctx, state, maxItems);
    }
    if (input.enableScrapeByUrl && (await state.canContinue(maxItems))) {
        await runScrapeByUrl(input, client, browser, ctx, state, maxItems);
    }

    const totalPushed = await state.getTotalPushed();
    log.info(LogMessages.runComplete(totalPushed));
    const stoppedByLimit = await state.getShouldStop();

    return { totalPushed, spendingLimitReached: stoppedByLimit, paywall };
}

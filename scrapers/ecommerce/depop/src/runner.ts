import type { ActorInput, DatasetRecord, RunActorResult, RunContext } from './types.js';
import type { DepopClient } from './utils/depopClient.js';
import { normalizeInput } from './normalizeInput.js';
import { runListingSearch } from './features/listingSearch.js';
import { runListingDetails } from './features/listingDetails.js';
import { runSellerProfile } from './features/sellerProfile.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { runTrending } from './features/trending.js';
import { LogMessages } from './utils/actorLog.js';
import { KEYWORD_CONCURRENCY } from './utils/concurrency.js';
import { applyFreeTierLimit, evaluatePaywall } from './utils/paywall.js';
import { DepopRunState } from './utils/runState.js';
import { sendWebhook } from './utils/webhook.js';

const DEPOP_URL_RE = /depop\.com/i;

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

export function validateInput(input: ActorInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox.');
    }

    if (input.enableListingSearch !== false) {
        const keywords = input.searchKeywords?.length
            ? input.searchKeywords
            : input.searchKeyword?.trim()
              ? [input.searchKeyword.trim()]
              : [];
        if (!keywords.length) {
            throw new Error('Listing Search is enabled but searchKeywords is empty.');
        }
    }

    if (input.enableListingDetails) {
        const hasSlugs = Boolean(input.listingSlugs?.length);
        const hasUrls = Boolean(input.listingUrls?.length);
        if (!hasSlugs && !hasUrls) {
            throw new Error('Listing Details is enabled but listingSlugs/listingUrls is empty.');
        }
    }

    if (input.enableSellerProfile) {
        if (!input.sellerUsernames?.length) {
            throw new Error('Seller Profile is enabled but sellerUsernames is empty.');
        }
    }

    if (input.enableScrapeByUrl) {
        const urls = input.scrapeUrls?.length ? input.scrapeUrls : [];
        if (!urls.length) {
            throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
        }
        for (const url of urls) {
            if (!DEPOP_URL_RE.test(url)) {
                throw new Error(`Invalid Depop URL: ${url}`);
            }
        }
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export function getEnabledFeatures(input: ActorInput): string[] {
    const features: string[] = [];
    if (input.enableListingSearch !== false) features.push('listing_search');
    if (input.enableListingDetails) features.push('listing_details');
    if (input.enableSellerProfile) features.push('seller_profile');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    if (input.enableTrending) features.push('trending');
    return features;
}

export async function runActor(
    rawInput: ActorInput,
    client: DepopClient,
    /** Returns false when user spending limit (or hard stop) is reached. */
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunContext['log'],
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const paywall = evaluatePaywall();
    if (paywall.detected) {
        if (paywall.isPaying) log.info(LogMessages.paywallPaying);
        else if (paywall.blocked) log.warning(LogMessages.paywallFreeBlocked);
        else log.warning(LogMessages.paywallFreeLimited(paywall.freeTierMaxItems));
    }

    if (paywall.blocked) {
        log.warning(LogMessages.freeTierBlockedExit);
        return { spendingLimitReached: false, totalPushed: 0, paywall, blocked: true };
    }

    const country = (input.country as 'US' | 'UK' | 'AU') ?? 'US';
    client.setCountry(country);

    const requestedMaxItems = input.maxItems ?? 10_000;
    const maxItems = Math.min(Math.max(applyFreeTierLimit(requestedMaxItems, paywall), 1), 50_000);
    const state = new DepopRunState();

    const enabled = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(LogMessages.region(country));
    log.info(LogMessages.parallelMode(KEYWORD_CONCURRENCY));
    if (input.webhookUrl) {
        log.info(LogMessages.webhookOn(input.webhookFormat ?? 'json'));
    }

    const pendingWebhooks = new Set<Promise<void>>();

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
                // Delivered in parallel so workers never wait on webhook latency,
                // but the run drains in-flight deliveries before finishing.
                let delivery: Promise<void>;
                delivery = sendWebhook(
                    record,
                    input.webhookUrl,
                    input.webhookFormat ?? 'json',
                    log.warning,
                ).finally(() => pendingWebhooks.delete(delivery));
                pendingWebhooks.add(delivery);
            }

            if (!shouldContinue) {
                const newlyReached = await state.markSpendingLimitReached();
                if (newlyReached) log.info(LogMessages.spendingLimitReached);
                return false;
            }

            return state.canContinue(maxItems);
        },
        log,
    };

    if (input.enableListingSearch !== false && (await state.canContinue(maxItems))) {
        await runListingSearch(input, client, ctx, state, maxItems);
    }
    if (input.enableListingDetails && (await state.canContinue(maxItems))) {
        await runListingDetails(input, client, ctx, state, maxItems);
    }
    if (input.enableSellerProfile && (await state.canContinue(maxItems))) {
        await runSellerProfile(input, client, ctx, state, maxItems);
    }
    if (input.enableScrapeByUrl && (await state.canContinue(maxItems))) {
        await runScrapeByUrl(input, client, ctx, state, maxItems);
    }
    if (input.enableTrending && (await state.canContinue(maxItems))) {
        await runTrending(input, client, ctx, state, maxItems);
    }

    if (pendingWebhooks.size) {
        await Promise.allSettled([...pendingWebhooks]);
    }

    const totalPushed = await state.getTotalPushed();
    log.info(LogMessages.runComplete(totalPushed));

    return {
        spendingLimitReached: await state.isSpendingLimitReached(),
        totalPushed,
        paywall,
        blocked: false,
    };
}

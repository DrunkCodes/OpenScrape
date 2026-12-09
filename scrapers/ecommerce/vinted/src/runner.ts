import type { ActorInput, DatasetRecord, RunActorResult, PaywallInfo, RunContext } from './types.js';
import type { VintedClient } from './utils/vintedClient.js';
import { normalizeInput } from './normalizeInput.js';
import { RunState } from './utils/runState.js';
import { runListingSearch } from './features/listingSearch.js';
import { runListingDetails } from './features/listingDetails.js';
import { runClosetListings } from './features/closetListings.js';
import { runSellerProfile } from './features/sellerProfile.js';
import { runSoldHistory } from './features/soldHistory.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { LogMessages } from './utils/actorLog.js';
import { applyFreeTier, FREE_TIER_MAX_ITEMS } from './utils/paywall.js';
import { DEFAULT_RUN_MAX_ITEMS } from './normalizeInput.js';
import { sendWebhook } from './utils/webhook.js';
import { KEYWORD_CONCURRENCY } from './utils/concurrency.js';

const VINTED_URL_RE = /(^|\.)vinted\.[a-z.]+$/i;

function isVintedish(value: string): boolean {
    try {
        return VINTED_URL_RE.test(new URL(value).hostname);
    } catch {
        // Also accept bare ids / slugs for the id-oriented features.
        return /^\d+$/.test(value.trim()) || /\d/.test(value);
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

export function validateInput(input: ActorInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox (Listing Search, Listing Details, Wardrobe Listings, Seller Profile, Sold Comps, or Scrape By URL).');
    }

    if (input.enableListingSearch !== false && !input.enableListingDetails && !input.enableClosetListings
        && !input.enableSellerProfile && !input.enableSoldHistory && !input.enableScrapeByUrl) {
        const keywords = input.searchKeywords?.length
            ? input.searchKeywords
            : input.searchKeyword?.trim()
              ? [input.searchKeyword.trim()]
              : [];
        if (!keywords.length) {
            throw new Error('Listing Search is enabled but searchKeywords is empty. Add at least one keyword, e.g. "carhartt detroit jacket".');
        }
    }

    if (input.enableListingDetails && !input.listingUrls?.length && !input.listingIds?.length) {
        throw new Error('Listing Details is enabled but listingUrls and listingIds are both empty.');
    }

    if (input.enableClosetListings && !input.sellerUsernames?.length) {
        throw new Error('Wardrobe Listings is enabled but sellerUsernames is empty. Add a Vinted member URL or numeric member id.');
    }

    if (input.enableSellerProfile && !input.sellerUsernames?.length) {
        throw new Error('Seller Profile is enabled but sellerUsernames is empty. Add a Vinted member URL or numeric member id.');
    }

    if (input.enableSoldHistory && !input.soldItemUrls?.length && !input.soldItemIds?.length) {
        throw new Error('Sold Comps is enabled but soldItemUrls and soldItemIds are both empty.');
    }

    if (input.enableScrapeByUrl) {
        const urls = input.scrapeUrls ?? [];
        if (!urls.length) {
            throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
        }
        for (const url of urls) {
            if (!isVintedish(url)) {
                throw new Error(`Invalid Vinted URL: ${url}`);
            }
        }
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export function getEnabledFeatures(input: ActorInput): string[] {
    const features: string[] = [];
    if (input.enableListingSearch) features.push('listing_search');
    if (input.enableListingDetails) features.push('listing_details');
    if (input.enableClosetListings) features.push('closet_listings');
    if (input.enableSellerProfile) features.push('seller_profile');
    if (input.enableSoldHistory) features.push('sold_history');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    return features;
}

export async function runActor(
    rawInput: ActorInput,
    client: VintedClient,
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
            log.warning('This Actor requires a paid Apify plan. Upgrade your plan to access live Vinted resale data.');
        } else if (paywallApplied.limited) {
            log.warning(`Free tier active — results capped at ${paywallApplied.freeTierMaxItems ?? FREE_TIER_MAX_ITEMS}. Upgrade to a paid Apify plan for unlimited vintage and thrift data exports.`);
        }
    }

    // Blocked free user (FREE_TIER_MODE=block): return an empty summary immediately.
    if (paywallApplied.blocked) {
        return { totalPushed: 0, spendingLimitReached: false, paywall };
    }

    const enabled = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(LogMessages.region(input.country ?? 'US'));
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

    if (input.enableListingSearch && (await state.canContinue(maxItems))) {
        await runListingSearch(input, client, ctx, state, maxItems);
    }
    if (input.enableListingDetails && (await state.canContinue(maxItems))) {
        await runListingDetails(input, client, ctx, state, maxItems);
    }
    if (input.enableClosetListings && (await state.canContinue(maxItems))) {
        await runClosetListings(input, client, ctx, state, maxItems);
    }
    if (input.enableSellerProfile && (await state.canContinue(maxItems))) {
        await runSellerProfile(input, client, ctx, state, maxItems);
    }
    if (input.enableSoldHistory && (await state.canContinue(maxItems))) {
        await runSoldHistory(input, client, ctx, state, maxItems);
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

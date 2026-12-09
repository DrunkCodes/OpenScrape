import type { ActorInput, DatasetRecord, RunActorResult, PaywallInfo, RunContext, WatchlistEntry } from './types.js';
import type { LeboncoinClient } from './utils/leboncoinClient.js';
import { normalizeInput } from './normalizeInput.js';
import { RunState } from './utils/runState.js';
import { runListingSearch } from './features/listingSearch.js';
import { runListingDetails } from './features/listingDetails.js';
import { runStoreInventory } from './features/storeInventory.js';
import { runSellerProfile } from './features/sellerProfile.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { runPriceHistory } from './features/priceHistory.js';
import { LogMessages } from './utils/actorLog.js';
import { applyFreeTier, FREE_TIER_MAX_ITEMS } from './utils/paywall.js';
import { DEFAULT_RUN_MAX_ITEMS } from './normalizeInput.js';
import { sendWebhook, isAlertWorthy } from './utils/webhook.js';
import { KEYWORD_CONCURRENCY } from './utils/concurrency.js';

const LBC_URL_RE = /leboncoin\.fr/i;

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

function isLeboncoinUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return LBC_URL_RE.test(parsed.hostname);
    } catch {
        return false;
    }
}

export function validateInput(input: ActorInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox (Listing Search, Listing Details, Store Inventory, Seller Profile, Scrape By URL, or Price History).');
    }

    if (input.enableListingSearch) {
        const keywords = input.searchKeywords?.length
            ? input.searchKeywords
            : input.searchKeyword?.trim()
              ? [input.searchKeyword.trim()]
              : [];
        if (!keywords.length) {
            throw new Error('Listing Search is enabled but searchKeywords is empty. Add at least one keyword, e.g. "carhartt".');
        }
    }

    if (input.enableListingDetails && !input.listingUrls?.length && !input.listingIds?.length) {
        throw new Error('Listing Details is enabled but listingUrls and listingIds are both empty.');
    }

    if (input.enableStoreInventory && !input.storeUrls?.length) {
        throw new Error('Store Inventory is enabled but storeUrls is empty.');
    }

    if (input.enableSellerProfile && !input.storeUrls?.length) {
        throw new Error('Seller Profile is enabled but storeUrls is empty.');
    }

    if (input.enableScrapeByUrl) {
        const urls = input.scrapeUrls ?? [];
        if (!urls.length) {
            throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
        }
        for (const url of urls) {
            if (!isLeboncoinUrl(url)) {
                throw new Error(`Invalid Leboncoin URL: ${url}`);
            }
        }
    }

    if (input.enablePriceHistory && !(input.watchlist?.length || input.watchlistIds?.length)) {
        throw new Error('Price History is enabled but watchlist and watchlistIds are both empty. Add saved entries like {"adId": "3261759281", "lastPrice": 59}.');
    }

    if (input.watchlist?.length) {
        for (const entry of input.watchlist) {
            const adId = String((entry as { adId?: unknown })?.adId ?? '').trim();
            if (!/^\d{6,12}$/.test(adId)) {
                throw new Error(`Invalid watchlist entry: adId must be a numeric Leboncoin ad ID, got "${adId}".`);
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
    if (input.enableStoreInventory) features.push('store_inventory');
    if (input.enableSellerProfile) features.push('seller_profile');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    if (input.enablePriceHistory) features.push('price_changed');
    return features;
}

export async function runActor(
    rawInput: ActorInput,
    client: LeboncoinClient,
    /** Returns false when user spending limit (or hard stop) is reached. */
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunContext['log'],
): Promise<RunActorResult & { watchlist: WatchlistEntry[] }> {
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
            log.warning('This Actor requires a paid Apify plan. Upgrade your plan to access live Leboncoin data.');
        } else if (paywallApplied.limited) {
            log.warning(`Free tier active — results capped at ${paywallApplied.freeTierMaxItems ?? FREE_TIER_MAX_ITEMS}. Upgrade to a paid Apify plan for unlimited French classifieds data exports.`);
        }
    }

    // Blocked free user (FREE_TIER_MODE=block): return an empty summary immediately.
    if (paywallApplied.blocked) {
        return { totalPushed: 0, spendingLimitReached: false, paywall, watchlist: [] };
    }

    const enabled = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(LogMessages.region('FR'));
    log.info(LogMessages.parallelMode(KEYWORD_CONCURRENCY));
    if (input.webhookUrl) {
        log.info(LogMessages.webhookOn(input.webhookFormat ?? 'json'));
    }

    // Watchlist-ready export: every ad-bearing row becomes a paste-able
    // {adId, lastPrice} entry for the next Price History run.
    const watchlist = new Map<string, WatchlistEntry>();
    const noteWatchEntry = (record: DatasetRecord): void => {
        const adId = (record as unknown as { ad_id?: string | null }).ad_id;
        const price = (record as unknown as { current_price?: number | null }).current_price;
        if (typeof adId === 'string' && /^\d{6,12}$/.test(adId) && !watchlist.has(adId)) {
            watchlist.set(adId, {
                adId,
                lastPrice: typeof price === 'number' && Number.isFinite(price) ? price : null,
            });
        }
    };

    const ctx: RunContext = {
        /**
         * Returns false only when the run must stop (spending limit / max items).
         * Duplicate keys return true (skip write, keep going).
         */
        pushData: async (record, dedupeKey) => {
            const slot = await state.claimSlot(maxItems, dedupeKey);
            if (slot === 'stop') return false;
            if (slot === 'skip') return true;

            noteWatchEntry(record);
            const shouldContinue = await pushData(record);

            if (shouldContinue && input.webhookUrl && isAlertWorthy(record)) {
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
    if (input.enableStoreInventory && (await state.canContinue(maxItems))) {
        await runStoreInventory(input, client, ctx, state, maxItems);
    }
    if (input.enableSellerProfile && (await state.canContinue(maxItems))) {
        await runSellerProfile(input, client, ctx, state, maxItems);
    }
    if (input.enableScrapeByUrl && (await state.canContinue(maxItems))) {
        await runScrapeByUrl(input, client, ctx, state, maxItems);
    }
    if (input.enablePriceHistory && (await state.canContinue(maxItems))) {
        await runPriceHistory(input, client, ctx, state, maxItems);
    }

    const totalPushed = await state.getTotalPushed();
    log.info(LogMessages.runComplete(totalPushed));
    const watchEntries = [...watchlist.values()];
    if (input.webhookUrl && watchEntries.length) {
        log.info(LogMessages.webhookAlertsOnly(watchEntries.length));
    }

    // The run stop signal is only set by a spending-limit callback; hitting
    // maxItems (user-requested cap or free-tier cap) is a normal completion.
    const stoppedByLimit = await state.getShouldStop();

    return {
        totalPushed,
        spendingLimitReached: stoppedByLimit,
        paywall,
        watchlist: watchEntries,
    };
}

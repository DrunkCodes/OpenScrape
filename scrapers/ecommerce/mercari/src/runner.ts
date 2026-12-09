import type { ActorInput, DatasetRecord, RunScraperResult, RunContext } from './types.js';
import type { MercariClient } from './utils/mercariClient.js';
import { normalizeInput } from './normalizeInput.js';
import { runListingSearch } from './features/listingSearch.js';
import { runListingDetails } from './features/listingDetails.js';
import { runSellerListings } from './features/sellerListings.js';
import { runSellerProfile } from './features/sellerProfile.js';
import { runSoldHistory } from './features/soldHistory.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { LogMessages } from './utils/actorLog.js';
import { KEYWORD_CONCURRENCY } from './utils/concurrency.js';
import { MercariRunState } from './utils/runState.js';
import { sendWebhook } from './utils/webhook.js';
import { applyFreeTier } from './utils/paywall.js';

const MERCARI_URL_RE = /mercari\.com/i;

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

/**
 * Trim heavy optional payloads. Raw source dumps never reach dataset rows.
 */
function finalizeRecord(record: DatasetRecord): DatasetRecord {
    const copy = { ...record } as DatasetRecord & { raw_data?: unknown; data?: unknown };
    if ('raw_data' in copy) delete copy.raw_data;
    if ('data' in copy) delete copy.data;
    return copy;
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
        const hasIds = Boolean(input.itemIds?.length);
        const hasUrls = Boolean(input.itemUrls?.length);
        if (!hasIds && !hasUrls) {
            throw new Error('Listing Details is enabled but itemIds/itemUrls is empty.');
        }
    }

    if (input.enableClosetListings || input.enableSellerProfile || input.enableSoldHistory) {
        if (!input.sellerIds?.length && !input.sellerUsernames?.length) {
            throw new Error('Seller feature enabled but sellerIds is empty.');
        }
    }

    if (input.enableScrapeByUrl) {
        const urls = input.scrapeUrls?.length ? input.scrapeUrls : [];
        if (!urls.length) {
            throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
        }
        for (const url of urls) {
            if (!MERCARI_URL_RE.test(url)) {
                throw new Error(`Invalid Mercari URL: ${url}`);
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
    if (input.enableClosetListings) features.push('closet_listings');
    if (input.enableSellerProfile) features.push('seller_profile');
    if (input.enableSoldHistory) features.push('sold_history');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    return features;
}

export async function runScraper(
    rawInput: ActorInput,
    client: MercariClient,
    /** Returns false when user spending limit (or hard stop) is reached. */
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunContext['log'],
): Promise<RunScraperResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // Apify Store free-tier gate: cap (or block) non-paying users before any collection starts.
    const paywall = applyFreeTier(input.maxItems ?? 10_000);
    input.maxItems = paywall.effectiveMaxItems;

    if (paywall.detected) {
        const tier = paywall.pricingTier ? `, tier: ${paywall.pricingTier}` : '';
        if (paywall.blocked) {
            log.warning(
                `This Actor requires a paid Apify plan${tier}. No data was exported — ` +
                    `free accounts are not allowed to run it. ` +
                    `Upgrade your Apify plan to access the data.`,
            );
        } else if (paywall.limited) {
            log.warning(
                `Free tier active — results capped at ${paywall.freeTierMaxItems}. ` +
                    `Upgrade to a paid Apify plan for unlimited vintage and thrift data exports.`,
            );
        } else {
            log.info('Paying user — full output.');
        }
    }

    // Blocked free user (FREE_TIER_MODE=block): exit before any data collection.
    if (paywall.blocked) {
        log.info(LogMessages.runComplete(0));
        return {
            spendingLimitReached: false,
            totalPushed: 0,
            paywall: {
                detected: paywall.detected,
                isPaying: paywall.isPaying,
                pricingTier: paywall.pricingTier,
                limited: paywall.limited,
                blocked: paywall.blocked,
                freeTierMaxItems: paywall.freeTierMaxItems,
            },
            paywallLimited: paywall.limited,
            paywallBlocked: paywall.blocked,
        };
    }

    const country = (input.country as 'US' | 'JP') ?? 'US';
    client.setCountry(country);

    const maxItems = Math.min(Math.max(input.maxItems ?? 10_000, 1), 50_000);
    const state = new MercariRunState();

    const enabled = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(LogMessages.region(country));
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

            const finalized = finalizeRecord(record);
            const shouldContinue = await pushData(finalized);

            if (shouldContinue && input.webhookUrl) {
                // Fire-and-forget so parallel workers are not blocked on alert delivery
                void sendWebhook(finalized, input.webhookUrl!, input.webhookFormat ?? 'json', log.warning);
            }

            if (!shouldContinue) {
                const newlyReached = await state.markSpendingLimitReached();
                if (newlyReached) {
                    log.info(paywall.limited ? LogMessages.freeTierCapReached : LogMessages.spendingLimitReached);
                }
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
    if (input.enableClosetListings && (await state.canContinue(maxItems))) {
        await runSellerListings(input, client, ctx, state, maxItems);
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

    return {
        spendingLimitReached: await state.isSpendingLimitReached(),
        totalPushed,
        paywall: {
            detected: paywall.detected,
            isPaying: paywall.isPaying,
            pricingTier: paywall.pricingTier,
            limited: paywall.limited,
            blocked: paywall.blocked,
            freeTierMaxItems: paywall.freeTierMaxItems,
        },
        paywallLimited: paywall.limited,
        paywallBlocked: paywall.blocked,
    };
}

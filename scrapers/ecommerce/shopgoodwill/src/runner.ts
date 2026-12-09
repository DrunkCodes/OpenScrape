/**
 * Validate input, apply the free-tier paywall, run the enabled features,
 * and aggregate a run summary. Every discovered item is streamed to the
 * dataset as it is collected — enriched in place, never filtered into
 * duplicate rows.
 */

import type { ActorInput, DatasetRecord, RunContext, RunSummary } from './types.js';
import type { NormalizedInput, RunLogger } from './runTypes.js';
import { normalizeInput } from './normalizeInput.js';
import type { SgwClient } from './client/sgwClient.js';
import { runListingSearch } from './features/listingSearch.js';
import { runListingDetails } from './features/listingDetails.js';
import { runClosetListings } from './features/closetListings.js';
import { runSellerProfile } from './features/sellerProfile.js';
import { runSoldComps } from './features/soldComps.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { LogMessages } from './utils/actorLog.js';
import { KEYWORD_CONCURRENCY } from './utils/concurrency.js';
import { RunState } from './utils/runState.js';
import { sendWebhook } from './utils/webhook.js';
import { applyFreeTier } from './utils/paywall.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';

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
        if (!input.listingIds?.length) {
            throw new Error('Listing Details is enabled but listingIds is empty.');
        }
    }

    if (input.enableClosetListings) {
        if (!input.sellerIds?.length) {
            throw new Error('Closet Listings is enabled but sellerIds is empty.');
        }
    }

    if (input.enableSellerProfile) {
        if (!input.sellerIds?.length) {
            throw new Error('Seller Profile is enabled but sellerIds is empty.');
        }
    }

    if (input.enableSoldComps) {
        if (!input.soldKeywords?.length && !input.sellerIds?.length) {
            throw new Error(
                'Sold Comps is enabled but both soldKeywords and sellerIds are empty. Provide at least one.',
            );
        }
    }

    if (input.enableScrapeByUrl) {
        if (!input.scrapeUrls?.length) {
            throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
        }
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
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
    if (input.enableListingSearch !== false) features.push('listing_search');
    if (input.enableListingDetails) features.push('listing_details');
    if (input.enableClosetListings) features.push('closet_listings');
    if (input.enableSellerProfile) features.push('seller_profile');
    if (input.enableSoldComps) features.push('sold_comps');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    return features;
}

/**
 * Rough upper bound of the rows this run could produce, from the per-feature
 * limits only (there is no global cap). Used to size the free-tier clamp.
 */
function estimateRequestedVolume(input: ActorInput): number {
    let total = 0;
    if (input.enableListingSearch !== false) {
        const keywords = input.searchKeywords?.length
            ? input.searchKeywords
            : input.searchKeyword?.trim()
              ? [input.searchKeyword.trim()]
              : [];
        total += keywords.length * Math.min(Math.max(input.searchMaxResults ?? 10, 1), 200);
    }
    if (input.enableListingDetails) total += input.listingIds?.length ?? 0;
    if (input.enableClosetListings) {
        total += (input.sellerIds?.length ?? 0) * Math.min(Math.max(input.closetMaxListings ?? 50, 1), 1000);
    }
    if (input.enableSellerProfile) total += input.sellerIds?.length ?? 0;
    if (input.enableSoldComps) total += Math.min(Math.max(input.soldMaxItems ?? 50, 1), 1000);
    if (input.enableScrapeByUrl) total += (input.scrapeUrls?.length ?? 0) * 20; // pages cap per URL
    return Math.max(total, 1);
}

/** Outer push callback: return `false` when PPE budget is exhausted after a write. */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean>;

export async function runActor(
    rawInput: ActorInput,
    client: SgwClient,
    pushData: PushDataFn,
    log: RunLogger,
): Promise<RunSummary> {
    const input = normalizeInput(rawInput) as NormalizedInput;
    validateInput(input);

    // Apify Store free-tier gate: cap (or block) non-paying users.
    // Evaluated after validation, before any collection or charging.
    // Result volume is owned by the per-feature (sectional) limits; the free-tier
    // cap is derived from their sum so a free run still stops after its trial.
    const requestedMaxItems = estimateRequestedVolume(input);
    const paywall = applyFreeTier(requestedMaxItems);
    const maxItems = paywall.effectiveMaxItems; // 0 = uncapped for paying/local runs

    if (paywall.detected) {
        const tier = paywall.pricingTier ? `, tier: ${paywall.pricingTier}` : '';
        if (paywall.blocked) {
            log.warning(
                `This Actor requires a paid Apify plan${tier}. No data was exported — ` +
                    `free accounts are not allowed to run it. ` +
                    `Upgrade your plan to access live thrift and resale data.`,
            );
        } else if (paywall.limited) {
            log.warning(
                `Free tier active — results capped at ${paywall.freeTierMaxItems}. ` +
                    `Upgrade to a paid Apify plan for unlimited vintage and thrift data exports.`,
            );
        } else if (paywall.isPaying) {
            log.info('Paying user — full output.');
        }
    }

    // Blocked free user (FREE_TIER_MODE=block): stop before any data collection or charging.
    if (paywall.blocked) {
        return {
            features: getEnabledFeatures(input),
            featureCounts: {},
            totalPushed: 0,
            errors: [],
            spendingLimitReached: false,
            paywall: {
                detected: paywall.detected,
                isPaying: paywall.isPaying,
                pricingTier: paywall.pricingTier,
                limited: paywall.limited,
                blocked: paywall.blocked,
                freeTierMaxItems: paywall.freeTierMaxItems,
            },
        };
    }

    const enabledFeatures = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabledFeatures));
    log.info(LogMessages.parallelMode(KEYWORD_CONCURRENCY));
    if (input.webhookUrl) {
        log.info(LogMessages.webhookOn(input.webhookFormat ?? 'json'));
    }

    const state = new RunState();
    const featureCounts: Record<string, number> = {};
    let spendingLimitReached = false;
    let stopped = false;

    // Convert the uncapped sentinel (0) into a very high ceiling for the shared state.
    const effectiveCap = maxItems > 0 ? maxItems : 2_000_000_000;

    const ctx: RunContext = {
        /**
         * Streams one row at a time. Returns false only when the run must stop
         * (spending limit / max items). Duplicate keys return true (skip, keep going).
         */
        pushData: async (record, dedupeKey) => {
            if (stopped) return false;
            const slot = await state.claimSlot(effectiveCap, dedupeKey);
            if (slot === 'stop') return false;
            if (slot === 'skip') return true;

            const shouldContinue = await pushData(record);
            if (shouldContinue) {
                featureCounts[record.featureType] = (featureCounts[record.featureType] ?? 0) + 1;
                if (input.webhookUrl) {
                    // Fire-and-forget so parallel workers are not blocked on webhook latency.
                    void sendWebhook(record, input.webhookUrl, input.webhookFormat ?? 'json', log.warning);
                }
            }

            if (!shouldContinue) {
                const newlyReached = await state.markSpendingLimitReached();
                if (newlyReached) log.info(LogMessages.spendingLimitReached);
                spendingLimitReached = true;
                return false;
            }

            if (!(await state.canContinue(effectiveCap))) {
                stopped = true;
                return false;
            }
            return true;
        },
        log,
    };

    try {
        if (input.enableListingSearch !== false && (await state.canContinue(effectiveCap))) {
            await runListingSearch(input, client, ctx, state, effectiveCap);
        }
        if (input.enableListingDetails && (await state.canContinue(effectiveCap))) {
            await runListingDetails(input.listingIds ?? [], client, ctx, state, effectiveCap);
        }
        if (input.enableClosetListings && (await state.canContinue(effectiveCap))) {
            await runClosetListings(
                input.sellerIds ?? [],
                {
                    maxPerSeller: input.closetMaxListings ?? 50,
                    categories: input.closetCategories?.length
                        ? input.closetCategories.join(',')
                        : undefined,
                    maxPages: input.scrapeMaxPages ?? 3,
                },
                client,
                ctx,
                state,
                effectiveCap,
            );
        }
        if (input.enableSellerProfile && (await state.canContinue(effectiveCap))) {
            await runSellerProfile(input.sellerIds ?? [], client, ctx, state, effectiveCap);
        }
        if (input.enableSoldComps && (await state.canContinue(effectiveCap))) {
            await runSoldComps(
                input.soldKeywords ?? [],
                input.sellerIds ?? [],
                {
                    daysBack: input.soldDaysBack ?? 7,
                    maxItems: input.soldMaxItems ?? 50,
                },
                client,
                ctx,
                state,
                effectiveCap,
            );
        }
        if (input.enableScrapeByUrl && (await state.canContinue(effectiveCap))) {
            await runScrapeByUrl(
                input.scrapeUrls ?? [],
                { maxPages: input.scrapeMaxPages ?? 3 },
                client,
                ctx,
                state,
                effectiveCap,
            );
        }
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info(LogMessages.spendingLimitReached);
        } else {
            throw error;
        }
    }

    const totalPushed = await state.getTotalPushed();
    log.info(LogMessages.runComplete(totalPushed));

    return {
        features: enabledFeatures,
        featureCounts,
        totalPushed,
        errors: [],
        spendingLimitReached,
        paywall: {
            detected: paywall.detected,
            isPaying: paywall.isPaying,
            pricingTier: paywall.pricingTier,
            limited: paywall.limited,
            blocked: paywall.blocked,
            freeTierMaxItems: paywall.freeTierMaxItems,
        },
    };
}

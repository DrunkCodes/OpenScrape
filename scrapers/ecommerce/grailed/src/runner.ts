/**
 * Validate input, apply the free-tier paywall, orchestrate features, and
 * aggregate the run summary.
 */

import { normalizeInput, deriveMaxItems } from './normalizeInput.js';
import type { ActorInput, DatasetRecord, GrailedRecord, RunActorResult, RunLogger } from './types.js';
import type { GrailedClient } from './utils/grailedClient.js';
import { applyFreeTier } from './utils/paywall.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { GrailedRunState } from './utils/runState.js';
import { sendWebhook } from './utils/webhook.js';
import { LogMessages } from './utils/actorLog.js';
import { KEYWORD_CONCURRENCY } from './utils/concurrency.js';
import { safeErrorMessage } from './utils/safeLog.js';
import { runListingSearch } from './features/listingSearch.js';
import { runListingDetails } from './features/listingDetails.js';
import { runClosetListings } from './features/closetListings.js';
import { runSellerProfile } from './features/sellerProfile.js';
import { runSoldComps } from './features/soldComps.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import type { FeatureContext } from './featureContext.js';

const GRAILED_URL_RE = /grailed\.com/i;
const GRAILED_HOSTS = new Set(['grailed.com', 'www.grailed.com']);

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

/** Drop the optional extended block unless the user asked for it. */
function finalizeRecord(record: DatasetRecord, includeRaw: boolean): DatasetRecord {
    if (includeRaw) return record;
    const copy = { ...record } as DatasetRecord & { data?: unknown };
    if ('data' in copy) delete copy.data;
    return copy;
}

export function validateInput(input: ActorInput): void {
    const enabled: string[] = [];
    if (input.enableListingSearch !== false) enabled.push('listing_search');
    if (input.enableListingDetails) enabled.push('listing_details');
    if (input.enableClosetListings) enabled.push('closet_listings');
    if (input.enableSellerProfile) enabled.push('seller_profile');
    if (input.enableSoldComps) enabled.push('sold_comps');
    if (input.enableScrapeByUrl) enabled.push('scrape_by_url');

    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox.');
    }

    if (input.enableListingSearch !== false && !(input.searchKeywords?.length)) {
        throw new Error('Listing Search is enabled but searchKeywords is empty.');
    }

    if (input.enableListingDetails && !(input.listingUrls?.length)) {
        throw new Error('Listing Details is enabled but listingUrls is empty (IDs or Grailed listing URLs).');
    }

    if (
        (input.enableClosetListings || input.enableSellerProfile) &&
        !(input.sellerUsernames?.length)
    ) {
        throw new Error('Closet Listings / Seller Profile are enabled but sellerUsernames is empty.');
    }

    if (
        input.enableSoldComps &&
        !(input.sellerUsernames?.length) &&
        !(input.soldKeywords?.length)
    ) {
        throw new Error('Sold comps is enabled but sellerUsernames and soldKeywords are both empty.');
    }

    if (input.enableScrapeByUrl && !(input.scrapeUrls?.length)) {
        throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
    }

    if (input.enableScrapeByUrl) {
        for (const url of input.scrapeUrls ?? []) {
            const trimmed = url.trim();
            let parsed: URL;
            try {
                parsed = new URL(trimmed);
            } catch {
                throw new Error(`Invalid Grailed URL: ${url}`);
            }
            if (!GRAILED_HOSTS.has(parsed.hostname)) {
                // Allow URL-shaped IDs (bare listing IDs are valid in Listing Details, not here)
                if (!/grailed\.com/i.test(trimmed) || !GRAILED_URL_RE.test(parsed.hostname)) {
                    throw new Error(`Invalid Grailed URL: ${url}`);
                }
            }
        }
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

/** Outer push callback: return `false` when the PPE budget is exhausted after a write. */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean>;

export async function runActor(
    rawInput: ActorInput,
    client: GrailedClient,
    pushData: PushDataFn,
    log: RunLogger,
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // ── Free-tier paywall: evaluate early, before any collection ────────────
    // The run budget is the sum of the per-section caps — there is no separate
    // global cap. The paywall (free-tier 2-item sample) still applies on top.
    const paywall = applyFreeTier(deriveMaxItems(input));
    const maxItems = paywall.effectiveMaxItems;
    const state = new GrailedRunState();

    const paywallSummary = {
        detected: paywall.detected,
        isPaying: paywall.isPaying,
        pricingTier: paywall.pricingTier,
        limited: paywall.limited,
        blocked: paywall.blocked,
        freeTierMaxItems: paywall.freeTierMaxItems,
    };

    if (paywall.blocked) {
        log.warning(
            'This Actor requires a paid Apify plan. Upgrade your plan to access live resale data.',
        );
        return {
            totalPushed: 0,
            featureCounts: {},
            spendingLimitReached: false,
            paywall: paywallSummary,
            featureErrors: [],
        };
    }

    if (paywall.detected && paywall.isPaying) {
        log.info('Paying user — full output.');
    } else if (paywall.limited) {
        log.warning(
            `Free tier active — results capped at ${paywall.freeTierMaxItems}. `
            + 'Upgrade to a paid Apify plan for unlimited vintage and thrift data exports.',
        );
    }

    log.info(LogMessages.featuresEnabled(getEnabledFeatures(input)));
    log.info(`Run budget: up to ${maxItems} record(s) from your section caps` + (paywall.limited ? ' (free-tier cap applied)' : ''));
    log.info(LogMessages.parallelMode(KEYWORD_CONCURRENCY));
    if (input.webhookUrl) {
        log.info(
            `Webhook enabled (${input.webhookFormat}) — each record is saved to the dataset and also sent to your URL.`,
        );
    }

    // ── Shared push pipeline: dedupe → write+charge → webhook ───────────────
    let spendingLimitReached = false;

    const ctx = {
        log,
        state,
        pushData: async (record: GrailedRecord, dedupeKey?: string): Promise<boolean> => {
            if (spendingLimitReached) throw new SpendingLimitReachedError();

            const slot = await state.claimSlot(maxItems, dedupeKey);
            if (slot === 'stop') return false;
            if (slot === 'skip') return true;

            const finalized = finalizeRecord(record, input.includeRaw);
            let shouldContinue: boolean;
            try {
                shouldContinue = (await pushData(finalized)) !== false;
            } catch (error) {
                if (error instanceof SpendingLimitReachedError) throw error;
                throw error;
            }

            if (shouldContinue && input.webhookUrl) {
                // Fire-and-forget so parallel workers are not blocked on webhook latency
                void sendWebhook(finalized, input.webhookUrl, input.webhookFormat, log.warning);
            }

            if (!shouldContinue) {
                const newlyReached = await state.markSpendingLimitReached();
                if (newlyReached) log.info(LogMessages.spendingLimitReached);
                return false;
            }

            return state.canContinue(maxItems);
        },
    };

    const fc: FeatureContext = { client, input, ctx, maxItems };

    // ── Run enabled features in sequence (each internally parallel) ─────────
    // A feature failure is logged with a clean message and the run continues
    // with the remaining features — the run itself never crashes.
    const featureErrors: string[] = [];
    const runFeature = async (name: string, feature: () => Promise<void>): Promise<void> => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            await feature();
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            log.warning(`Feature ${name} stopped: ${safeErrorMessage(error)}`);
            featureErrors.push(name);
        }
    };

    try {
        if (input.enableListingSearch) await runFeature('Listing Search', () => runListingSearch(fc));
        if (input.enableListingDetails) await runFeature('Listing Details', () => runListingDetails(fc));
        if (input.enableClosetListings) await runFeature('Closet Listings', () => runClosetListings(fc));
        if (input.enableSellerProfile) await runFeature('Seller Profile', () => runSellerProfile(fc));
        if (input.enableSoldComps) await runFeature('Sold comps', () => runSoldComps(fc));
        if (input.enableScrapeByUrl) await runFeature('Scrape By URL', () => runScrapeByUrl(fc));
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info('User spending limit reached — export finished gracefully.');
        } else {
            log.error(`Run stopped: ${safeErrorMessage(error)}`);
        }
    }

    const totalPushed = await state.getTotalPushed();
    const featureCounts = await state.getFeatureCounts();
    log.info(LogMessages.runComplete(totalPushed));

    return {
        totalPushed,
        featureCounts,
        spendingLimitReached: spendingLimitReached || (await state.isSpendingLimitReached()),
        paywall: paywallSummary,
        featureErrors,
    };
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

/** Validate input, apply the free-tier gate, run features and aggregate a summary. */
import type { TripadvisorClient } from './clients/tripadvisorClient.js';
import { runListingDiscovery } from './features/listingDiscovery.js';
import { runPlaceDetails } from './features/placeDetails.js';
import { runReviews } from './features/reviews.js';
import { normalizeInput } from './normalizeInput.js';
import type {
    ActorInput,
    DatasetRecord,
    FeatureType,
    NormalizedInput,
    PushDataFn,
    RunLogger,
    RunSummary,
} from './types.js';
import { LogMessages } from './utils/actorLog.js';
import { applyFreeTier } from './utils/paywall.js';
import { resolveRunDeadline } from './utils/runBudget.js';
import { ScanState } from './utils/scanState.js';

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableListingDiscovery) features.push('listing_discovery');
    if (input.enablePlaceDetails) features.push('place_details');
    if (input.enableReviews) features.push('reviews');
    return features;
}

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

export function validateInput(input: NormalizedInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one of: Listing Discovery, Place Details or Reviews.');
    }

    if (input.enableListingDiscovery && !input.listingTasks.length) {
        throw new Error('Listing Discovery is enabled but no markets are defined. Add at least one category + market row.');
    }
    if (input.enablePlaceDetails && !input.placeUrls.length) {
        throw new Error('Place Details is enabled but no business URLs were provided.');
    }
    if (input.enableReviews && !input.reviewUrls.length) {
        throw new Error('Reviews is enabled but no business URLs were provided.');
    }
    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

function emptyCounts(): Record<FeatureType, number> {
    return { listing: 0, place: 0, review: 0 };
}

export async function runActor(
    rawInput: ActorInput,
    client: TripadvisorClient,
    pushData: PushDataFn,
    log: RunLogger,
): Promise<RunSummary> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // Apify Store free-tier gate: block (or cap) non-paying users.
    const paywall = applyFreeTier(input.maxItems, input.maxPerTask);
    input.maxItems = paywall.effectiveMaxItems;
    input.maxPerTask = paywall.effectiveMaxPerTask;

    const features = getEnabledFeatures(input);
    log.info(`Enabled features: ${features.join(', ')}`);

    if (paywall.detected) {
        const tier = paywall.pricingTier ? ` (tier: ${paywall.pricingTier})` : '';
        if (paywall.blocked) {
            log.warning(
                `This Actor requires a paid Apify plan${tier}. No data was exported — free accounts are not allowed to run it. ` +
                    'Upgrade your Apify plan to access the data.',
            );
        } else if (paywall.limited) {
            log.warning(
                `Free plan — output is limited to ${paywall.freeTierMaxItems} result(s) per run and ` +
                    `${paywall.freeTierMaxUsersPerAccount} per market${tier}. ` +
                    'Upgrade to a paid Apify plan for full, unlimited output.',
            );
        } else {
            log.info(`Paying user — full output.${tier}`);
        }
    }

    const paywallSummary = {
        detected: paywall.detected,
        isPaying: paywall.isPaying,
        pricingTier: paywall.pricingTier,
        limited: paywall.limited,
        blocked: paywall.blocked,
        freeTierMaxItems: paywall.freeTierMaxItems,
        freeTierMaxUsersPerAccount: paywall.freeTierMaxUsersPerAccount,
    };

    // Blocked free user: return an empty summary without collecting anything.
    if (paywall.blocked) {
        return {
            features,
            markets: input.listingTasks.map((task) => task.label),
            recordsByType: emptyCounts(),
            totalRecords: 0,
            errors: [],
            marketsWithoutResults: [],
            spendingLimitReached: false,
            timeLimitReached: false,
            paywall: paywallSummary,
        };
    }

    const recordsByType = emptyCounts();
    const scan = new ScanState({
        pushData: async (record: DatasetRecord) => {
            const canContinue = await pushData(record);
            recordsByType[record.featureType] += 1;
            return canContinue;
        },
        runDeadlineAt: resolveRunDeadline(),
    });

    const errors: string[] = [];
    const marketsWithoutResults: string[] = [];
    try {
        if (input.enableListingDiscovery) {
            const discovery = await runListingDiscovery(input, client, log, scan);
            marketsWithoutResults.push(...discovery.emptyMarkets);
        }
        if (input.enablePlaceDetails) await runPlaceDetails(input, client, log, scan);
        if (input.enableReviews) await runReviews(input, client, log, scan);
    } catch {
        // Never surface raw failures: report a single, user-facing sentence.
        errors.push('A collection error occurred — the run finished gracefully.');
        log.error('Something went wrong during collection — finishing gracefully.');
    }

    const totalRecords = recordsByType.listing + recordsByType.place + recordsByType.review;
    const timeLimitReached = scan.timeExpired;
    if (timeLimitReached) log.warning(LogMessages.timeLimitReached);

    return {
        features,
        markets: input.listingTasks.map((task) => task.label),
        recordsByType,
        totalRecords,
        errors,
        marketsWithoutResults,
        spendingLimitReached: scan.spendingLimitReached,
        timeLimitReached,
        paywall: paywallSummary,
    };
}

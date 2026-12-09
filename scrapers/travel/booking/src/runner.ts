/** Validate input, apply the free-tier gate, run features and aggregate a summary. */
import type { BookingClient } from './clients/bookingClient.js';
import { runListingDiscovery } from './features/listingDiscovery.js';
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
import { applyFreeTier } from './utils/paywall.js';
import { ScanState } from './utils/scanState.js';

/** Raised for user-facing input problems. Only these messages may be surfaced. */
export class ValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ValidationError';
    }
}

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableListingDiscovery) features.push('property_discovery');
    if (input.includeMarketBreakdown) features.push('market_breakdown');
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
    if (!input.enableListingDiscovery) {
        throw new ValidationError('Property Discovery is turned off. Enable it and add at least one destination.');
    }
    if (!input.listingTasks.length) {
        throw new ValidationError(
            'No destinations defined. Add at least one destination row (a city, a country, or a destination link).',
        );
    }
    if (input.minStarRating !== null && (input.minStarRating < 0 || input.minStarRating > 5)) {
        throw new ValidationError('Minimum star rating must be between 0 and 5.');
    }
    if (input.minReviewScore !== null && (input.minReviewScore < 0 || input.minReviewScore > 10)) {
        throw new ValidationError('Minimum review score must be between 0 and 10.');
    }
    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new ValidationError('webhookUrl must be a valid http or https URL.');
    }
}

function emptyCounts(): Record<FeatureType, number> {
    return { property: 0, destination: 0 };
}

export async function runActor(
    rawInput: ActorInput,
    client: BookingClient,
    pushData: PushDataFn,
    log: RunLogger,
): Promise<RunSummary> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // Apify Store free-tier gate: cap (or block) non-paying users.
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
                    `${paywall.freeTierMaxUsersPerAccount} per destination${tier}. ` +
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

    const destinations = input.listingTasks.map((task) => task.label);

    // Blocked free user: return an empty summary without collecting anything.
    if (paywall.blocked) {
        return {
            features,
            destinations,
            recordsByType: emptyCounts(),
            totalRecords: 0,
            errors: [],
            spendingLimitReached: false,
            collectionCycles: client.upstreamRequestCount,
            paywall: paywallSummary,
        };
    }

    const recordsByType = emptyCounts();
    const scan = new ScanState(async (record: DatasetRecord) => {
        const canContinue = await pushData(record);
        recordsByType[record.featureType] += 1;
        return canContinue;
    });

    const errors: string[] = [];
    try {
        await runListingDiscovery(input, client, log, scan);
    } catch {
        // Never surface raw failures: report a single, user-facing sentence.
        errors.push('A collection error occurred — the run finished gracefully.');
        log.error('Something went wrong during collection — finishing gracefully.');
    }

    const totalRecords = recordsByType.property + recordsByType.destination;

    return {
        features,
        destinations,
        recordsByType,
        totalRecords,
        errors,
        spendingLimitReached: scan.spendingLimitReached,
        collectionCycles: client.upstreamRequestCount,
        paywall: paywallSummary,
    };
}

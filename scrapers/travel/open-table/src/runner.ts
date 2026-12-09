/** Validate input, apply the free-tier gate, run features and aggregate a summary. */
import type { OpenTableClient } from './clients/opentableClient.js';
import { runRestaurantDetails } from './features/restaurantDetails.js';
import { runSearch } from './features/search.js';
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
import { describeFailure } from './utils/actorLog.js';
import { applyFreeTier } from './utils/paywall.js';
import { ScanState } from './utils/scanState.js';

/** Thrown for invalid user input — the message is safe to show to the user. */
export class InputValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'InputValidationError';
    }
}

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableSearch) features.push('restaurant_discovery');
    if (input.enableRestaurantDetails) features.push('restaurant_details');
    if (input.enrichContacts) features.push('lead_details');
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
    const enabled = getEnabledFeatures(input).filter((feature) => feature !== 'lead_details');
    if (!enabled.length) {
        throw new InputValidationError(
            'No features enabled. Enable at least one of: Restaurant Discovery or Restaurant Details.',
        );
    }
    if (input.enableSearch && !input.searchTasks.length) {
        throw new InputValidationError(
            'Restaurant Discovery is enabled but no search tasks are defined. Add at least one keyword + market row.',
        );
    }
    if (input.enableRestaurantDetails && !input.restaurantUrls.length && !input.restaurantIds.length) {
        throw new InputValidationError(
            'Restaurant Details is enabled but no restaurant URLs or IDs were provided.',
        );
    }
    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new InputValidationError('webhookUrl must be a valid http or https URL.');
    }
}

function emptyCounts(): Record<FeatureType, number> {
    return { search: 0, restaurant_details: 0 };
}

export async function runActor(
    rawInput: ActorInput,
    client: OpenTableClient,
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
                `This Actor requires a paid Apify plan${tier}. No data was exported — free accounts cannot access the data. ` +
                    'Upgrade to a paid Apify plan to get full, unlimited results.',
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
            markets: input.searchTasks.map((task) => task.label),
            recordsByType: emptyCounts(),
            totalRecords: 0,
            errors: [],
            spendingLimitReached: false,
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
        if (input.enableSearch) await runSearch(input, client, log, scan);
        if (input.enableRestaurantDetails) await runRestaurantDetails(input, client, log, scan);
    } catch (error) {
        const message = describeFailure(error);
        errors.push(message);
        log.error(message);
    }

    const totalRecords = recordsByType.search + recordsByType.restaurant_details;

    return {
        features,
        markets: input.searchTasks.map((task) => task.label),
        recordsByType,
        totalRecords,
        errors,
        spendingLimitReached: scan.spendingLimitReached,
        paywall: paywallSummary,
    };
}

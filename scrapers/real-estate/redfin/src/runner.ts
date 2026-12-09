/**
 * Validate input, apply the free-tier gate, run the search, and aggregate a
 * run summary that is written to the key-value store as `OUTPUT`.
 */

import { resolveMarket, supportedMarketLabels } from './config/markets.js';
import { runListingSearch, type SearchCounters } from './features/listingSearch.js';
import { isUsableWebhookUrl, normalizeInput } from './normalizeInput.js';
import type {
    ActorInput,
    DatasetRecord,
    NormalizedInput,
    RunContext,
    RunLogger,
    RunSummary,
    RunSummaryPaywall,
} from './types.js';
import { applyFreeTier } from './utils/paywall.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { InputError, safeErrorMessage } from './utils/safeLog.js';
import { RunState } from './utils/runState.js';
import { sendWebhook } from './utils/webhook.js';
import type { ListingClient } from './utils/listingClient.js';

/** Outer write callback: returns `false` once the run budget is exhausted. */
export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export function validateInput(input: NormalizedInput): void {
    if (!input.searchLocations.length) {
        throw new InputError('No metros selected. Add at least one metro in "Metros to collect".');
    }

    const unsupported = input.searchLocations.filter((location) => !resolveMarket(location));
    if (unsupported.length) {
        throw new InputError(
            `Unsupported location(s): ${unsupported.join(', ')}. ` +
                `Supported metros: ${supportedMarketLabels().join(', ')}.`,
        );
    }

    if (input.maxItems < 1) throw new InputError('Max total results must be at least 1.');

    const { minPrice, maxPrice, minBeds, maxBeds, minSqft, maxSqft } = input.filters;
    if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
        throw new InputError('Minimum price cannot be greater than maximum price.');
    }
    if (minBeds !== null && maxBeds !== null && minBeds > maxBeds) {
        throw new InputError('Minimum bedrooms cannot be greater than maximum bedrooms.');
    }
    if (minSqft !== null && maxSqft !== null && minSqft > maxSqft) {
        throw new InputError('Minimum living area cannot be greater than maximum living area.');
    }

    if (input.webhookUrl && !isUsableWebhookUrl(input.webhookUrl)) {
        throw new InputError('Webhook URL must be a valid web address starting with http:// or https://.');
    }
}

function paywallSummary(paywall: ReturnType<typeof applyFreeTier>): RunSummaryPaywall {
    return {
        detected: paywall.detected,
        isPaying: paywall.isPaying,
        pricingTier: paywall.pricingTier,
        limited: paywall.limited,
        blocked: paywall.blocked,
        freeTierMaxItems: paywall.freeTierMaxItems,
        freeTierMaxItemsPerSearch: paywall.freeTierMaxItemsPerSearch,
    };
}

function emptySummary(input: NormalizedInput, paywall: RunSummaryPaywall, startedAt: string): RunSummary {
    return {
        locations: input.searchLocations,
        listingsExported: 0,
        leadDetailsFound: 0,
        leadDetailsMissing: 0,
        errors: [],
        spendingLimitReached: false,
        startedAt,
        finishedAt: new Date().toISOString(),
        paywall,
    };
}

export async function runActor(
    rawInput: ActorInput,
    client: ListingClient,
    pushData: PushDataFn,
    log: RunLogger,
): Promise<RunSummary> {
    const startedAt = new Date().toISOString();
    const input = normalizeInput(rawInput);
    validateInput(input);

    // Apify Store free-tier gate: cap (or block) non-paying users before any work.
    const paywall = applyFreeTier(input.maxItems, input.maxResultsPerSearch);
    const gate = paywallSummary(paywall);
    input.maxItems = paywall.effectiveMaxItems;
    input.maxResultsPerSearch = paywall.effectiveMaxItemsPerSearch;

    if (paywall.detected) {
        if (paywall.isPaying) {
            log.info('Paying user — full output.');
        } else if (paywall.blocked) {
            log.warning(
                'This Actor is paid only. Free Apify accounts cannot access the data — ' +
                    'upgrade to a paid Apify plan to get full, unlimited data.',
            );
        } else {
            log.warning(
                `Free tier active — results are limited to ${paywall.freeTierMaxItems} per run and ` +
                    `${paywall.freeTierMaxItemsPerSearch} per metro. ` +
                    'Upgrade to a paid Apify plan to get full, unlimited data.',
            );
        }
    }

    // Blocked free user: stop before any collection or per-result charging.
    if (paywall.blocked) return emptySummary(input, gate, startedAt);

    log.info(
        `Collecting up to ${input.maxItems} listing(s) across ${input.searchLocations.length} metro(s).`,
    );
    log.info(
        input.enableLeadDetails
            ? 'Lead details: enabled — every listing is exported whether or not lead details are found.'
            : 'Lead details: disabled.',
    );
    if (input.webhookUrl) {
        log.info(
            `Webhook enabled (${input.webhookFormat}) — rows are saved to the dataset and also POSTed to your URL.`,
        );
    }

    const state = new RunState(input.maxItems);
    const counters: SearchCounters = { leadDetailsFound: 0, leadDetailsMissing: 0 };
    const errors: string[] = [];
    let spendingLimitReached = false;

    const ctx: RunContext = {
        pushData: async (record) => {
            if (spendingLimitReached) throw new SpendingLimitReachedError();

            const canContinue = await pushData(record);

            if (input.webhookUrl) {
                await sendWebhook(record, input.webhookUrl, input.webhookFormat, log.warning);
            }

            if (canContinue === false) {
                spendingLimitReached = true;
                log.info(
                    'The maximum cost set for this run was reached — stopping further collection.',
                );
            }
            return canContinue;
        },
        log,
    };

    try {
        await runListingSearch(input, client, ctx, state, counters);
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info('The maximum cost set for this run was reached — finished gracefully.');
        } else {
            const message = safeErrorMessage(error);
            errors.push(message);
            log.error(`Run stopped: ${message}`);
        }
    }

    return {
        locations: input.searchLocations,
        listingsExported: state.getTotalPushed(),
        leadDetailsFound: counters.leadDetailsFound,
        leadDetailsMissing: counters.leadDetailsMissing,
        errors,
        spendingLimitReached,
        startedAt,
        finishedAt: new Date().toISOString(),
        paywall: gate,
    };
}


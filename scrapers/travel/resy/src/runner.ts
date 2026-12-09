/** Validate input, apply the free-tier gate, run features and aggregate a summary. */
import type { ResyClient } from './clients/resyClient.js';
import { runCatalogScan } from './features/catalog.js';
import { runDiscovery } from './features/discovery.js';
import { runVenueDetails } from './features/venueDetails.js';
import { normalizeInput } from './normalizeInput.js';
import type {
    ActorInput,
    DatasetRecord,
    EnrichmentSummary,
    FeatureType,
    NormalizedInput,
    PushDataFn,
    RecordEnricher,
    RunLogger,
    RunSummary,
} from './types.js';
import { LogMessages, describeFailure } from './utils/actorLog.js';
import { applyFreeTier } from './utils/paywall.js';
import { ScanState } from './utils/scanState.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';

/** Thrown for invalid user input — the message is safe to show to the user. */
export class InputValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'InputValidationError';
    }
}

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableSearch) features.push('venue_discovery');
    if (input.enableCatalogScan) features.push('market_catalog');
    if (input.enableVenueDetails) features.push('venue_details');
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
        throw new InputValidationError(
            'No features enabled. Enable at least one of: Venue Discovery, Full Catalog Scan or Venue Details.',
        );
    }

    if (input.enableSearch && !input.searchTasks.length) {
        throw new InputValidationError(
            'Venue Discovery is enabled but no search tasks are defined. Add at least one keyword + market row.',
        );
    }

    if (input.enableVenueDetails && !input.venueUrls.length && !input.venueIds.length) {
        throw new InputValidationError(
            'Venue Details is enabled but no venue URLs or venue IDs were provided.',
        );
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new InputValidationError('webhookUrl must be a valid http or https URL.');
    }
}

function emptyCounts(): Record<FeatureType, number> {
    return { venue_discovery: 0, market_catalog: 0, venue_details: 0 };
}

function emptyEnrichment(enabled = false): EnrichmentSummary {
    return {
        enabled,
        attempted: 0,
        enriched: 0,
        notFound: 0,
        failed: 0,
        skippedNoLocation: 0,
        withWebsite: 0,
        withPhone: 0,
        withEmail: 0,
        withSocials: 0,
    };
}

export async function runActor(
    rawInput: ActorInput,
    client: ResyClient,
    pushData: PushDataFn,
    log: RunLogger,
    enricher: RecordEnricher | null = null,
): Promise<RunSummary> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // Apify Store free-tier gate: cap (or block) non-paying users.
    const paywall = applyFreeTier(input.maxItems, input.maxPerTask);
    input.maxItems = paywall.effectiveMaxItems;
    input.maxPerTask = paywall.effectiveMaxPerTask;

    // Enrichment only runs when the input actually asked for it.
    const activeEnricher = input.enrichContacts ? enricher : null;

    const features = getEnabledFeatures(input);
    log.info(`Enabled features: ${features.join(', ')}`);

    if (activeEnricher) log.info(LogMessages.enrichmentEnabled);

    if (paywall.detected) {
        const tier = paywall.pricingTier ? ` (tier: ${paywall.pricingTier})` : '';
        if (paywall.blocked) {
            log.warning(
                `This Actor requires a paid Apify plan${tier}. No data was exported — free accounts cannot access the data. ` +
                    'Upgrade to a paid Apify plan to get full, unlimited results.',
            );
        } else if (paywall.limited) {
            log.warning(
                `Free plan — output is limited to ${paywall.freeTierMaxItems} result(s) per run${tier}. ` +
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
            enrichment: emptyEnrichment(),
        };
    }

    // A record passes through enrichment on its way to the dataset, so contact
    // details are resolved one batch at a time and streamed out with the record.
    const state = new ScanState(async (record: DatasetRecord) =>
        pushData(activeEnricher ? await activeEnricher.enrich(record) : record),
    );
    const errors: string[] = [];

    try {
        // Explicit venue requests are served first so a URL/ID list is always
        // delivered, even when a broad discovery or catalog run fills the cap.
        if (input.enableVenueDetails) await runVenueDetails(input, client, log, state, activeEnricher);
        if (input.enableSearch && state.canContinue(input.maxItems)) {
            await runDiscovery(input, client, log, state, activeEnricher);
        }
        if (input.enableCatalogScan && state.canContinue(input.maxItems)) {
            await runCatalogScan(input, client, log, state, activeEnricher);
        }
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            log.info('Spending limit for this run reached — finished gracefully.');
        } else {
            // Never forward a raw error — rebuild it into one fixed, safe sentence.
            const message = describeFailure(error);
            errors.push(message);
            log.error(message);
        }
    }

    // A run that collected nothing should say so clearly — never silently.
    if (state.pushed === 0 && !errors.length) {
        const message =
            'No venues were collected. Check your market names and filters, confirm the proxy is enabled, then try again.';
        errors.push(message);
        log.warning(message);
    }

    const enrichment = activeEnricher ? activeEnricher.summary : emptyEnrichment();
    if (activeEnricher && enrichment.attempted > 0) {
        if (enrichment.enriched > 0) {
            log.info(
                LogMessages.enrichmentComplete({
                    matched: enrichment.enriched,
                    withWebsite: enrichment.withWebsite,
                    withPhone: enrichment.withPhone,
                    withEmail: enrichment.withEmail,
                }),
            );
        } else {
            log.warning(LogMessages.enrichmentNoneMatched);
        }
    }

    return {
        features,
        markets: input.searchTasks.map((task) => task.label),
        recordsByType: state.recordsByType,
        totalRecords: state.pushed,
        errors,
        spendingLimitReached: state.spendingLimitReached,
        paywall: paywallSummary,
        enrichment,
    };
}

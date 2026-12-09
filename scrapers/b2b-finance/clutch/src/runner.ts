/**
 * Runner orchestrator: input validation, free-tier gate, the run's warm-up,
 * streaming dataset push (each row is written as it is collected, with webhook
 * delivery and pay-per-event charging), and the run summary written to OUTPUT.
 */

import type {
    ActorInput,
    DatasetRecord,
    NormalizedInput,
    RunContext,
    RunLogger,
    RunSummary,
} from './types.js';
import { runCompanySearch } from './features/companySearch.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { DEFAULT_RUN_MAX_ITEMS, normalizeInput } from './normalizeInput.js';
import { RunState } from './utils/runState.js';
import type { ClutchClient } from './utils/clutchClient.js';
import { applyFreeTier } from './utils/paywall.js';
import { sendWebhook } from './utils/webhook.js';
import { UserFacingError, safeErrorMessage } from './utils/safeLog.js';

export class SpendingLimitReachedError extends Error {
    constructor() {
        super('Spending limit reached');
        this.name = 'SpendingLimitReachedError';
    }
}

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableCompanySearch) features.push('company_search');
    if (input.enableCompanyDetails) features.push('company_details');
    if (input.enableReviews) features.push('reviews');
    if (input.enableLeadDetails) features.push('lead_details');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    return features;
}

/** Features that discover rows on their own. */
const DISCOVERY_FEATURES = ['company_search', 'scrape_by_url'];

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
        throw new UserFacingError(
            'No features enabled. Turn on "Company search" (a demo lookup is pre-filled) or paste company links under "Company URLs".',
        );
    }

    const discovery = enabled.filter((feature) => DISCOVERY_FEATURES.includes(feature));
    if (!discovery.length) {
        throw new UserFacingError(
            'Turn on "Company search" or "Company URLs" so there are companies to collect — the detail, review, and lead options enrich the companies those two find.',
        );
    }

    if (input.enableCompanySearch && !input.searchTasks.length) {
        throw new UserFacingError(
            'Company search is enabled but the lookup list is empty. Add a row with a service (e.g. "developers", "agencies/digital-marketing") and, optionally, a market (e.g. "New York", "Texas", "uk").',
        );
    }
    for (const task of input.searchTasks) {
        if (!task.service) {
            throw new UserFacingError(
                'Every lookup row needs a service — what to browse, e.g. "developers", "web-designers", or "agencies/digital-marketing".',
            );
        }
    }

    if (input.enableScrapeByUrl && !input.scrapeUrls.length) {
        throw new UserFacingError(
            'Company URLs is enabled but the link list is empty. Paste company page links (https://clutch.co/profile/...) or turn the option off.',
        );
    }

    if (input.enableReviews && input.reviewsPerCompany < 1) {
        throw new UserFacingError('Reviews per company must be at least 1.');
    }

    if (input.maxItems < 1) {
        throw new UserFacingError('The run row limit must be at least 1.');
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new UserFacingError('Webhook URL must be a valid http or https link.');
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: ClutchClient,
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunLogger,
): Promise<RunSummary> {
    const started = Date.now();
    const input = normalizeInput(rawInput);
    validateInput(input);

    // ── Free-tier gate: hooked in early, before warm-up, collection, or charging. ──
    const paywall = applyFreeTier(input.maxItems);
    input.maxItems = paywall.effectiveMaxItems;
    // A free-tier cap is already explained by the paywall warning — the features
    // must not repeat it as a "run limit" the user could raise in the input.
    input.paywallLimited = paywall.limited;

    if (paywall.detected) {
        const tier = paywall.pricingTier ? `, tier: ${paywall.pricingTier}` : '';
        if (paywall.isPaying) {
            log.info('Paying user — full output.');
        } else if (paywall.blocked) {
            log.warning(
                `This Actor requires a paid Apify plan${tier}. No data was exported — ` +
                    `free accounts cannot export results. ` +
                    `Upgrade your Apify plan to get full, unlimited data.`,
            );
        } else {
            log.warning(
                `Free tier active — results are capped at ${paywall.freeTierMaxItems} per run${tier}. ` +
                    `Upgrade to a paid Apify plan to get full, unlimited data.`,
            );
        }
    }

    const errors: string[] = [];

    // Blocked free user: exit with an empty summary before any collection.
    if (paywall.blocked) {
        return {
            totalPushed: 0,
            durationMs: Date.now() - started,
            errors,
            spendingLimitReached: false,
            notes: [],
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

    const state = new RunState(input.maxItems);
    let spendingLimitReached = false;

    const ctx: RunContext = {
        pushData: async (record) => {
            if (spendingLimitReached) throw new SpendingLimitReachedError();
            const canContinue = await pushData(record);
            if (!canContinue) {
                spendingLimitReached = true;
                log.info('User spending limit reached — stopping collection to avoid unpaid work.');
            }
            // Deliver the webhook after the record is saved (best-effort).
            if (input.webhookUrl) {
                await sendWebhook(record, input.webhookUrl, input.webhookFormat, log.warning);
            }
            return canContinue;
        },
        log,
    };

    log.info(`Enabled features: ${getEnabledFeatures(input).join(', ')}`);
    // Only mention the run limit when something configured it below the default
    // (a free-tier cap is already reported by the paywall warning above).
    if (input.maxItems < DEFAULT_RUN_MAX_ITEMS && paywall.isPaying) {
        log.info(`Run limit: ${input.maxItems} row(s) total, across all features.`);
    }
    if (input.webhookUrl) {
        log.info(`Webhook enabled (${input.webhookFormat}) — records are saved to the dataset and also POSTed to your URL.`);
    }

    try {
        // Confirm the run's identity is accepted before the first lookup pays
        // for it, so the acceptance cost is spent once rather than per feature.
        await client.warmUp();
        if (input.enableCompanySearch) await runCompanySearch(input, client, ctx, state);
        if (input.enableScrapeByUrl) await runScrapeByUrl(input, client, ctx, state);
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info('User spending limit reached — run finished gracefully.');
        } else {
            // Single choke point: an unexpected error is never surfaced raw — it
            // can embed links, hosts, and identity details.
            const message = safeErrorMessage(error);
            errors.push(message);
            log.error(message);
        }
    }

    return {
        totalPushed: state.getTotalPushed(),
        durationMs: Date.now() - started,
        errors,
        spendingLimitReached,
        notes: state.getNotes(),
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

/**
 * Validate input, apply the free-tier gate, run the enabled features, and
 * aggregate a run summary.
 *
 * Key properties:
 *  - Results stream to the dataset in small chunks (low RAM on long runs).
 *  - Profile details / lead details ENRICH every business — they never filter
 *    businesses out, so the exported count stays predictable.
 *  - The free-tier gate is applied after validation and before any collection
 *    work or per-result charging.
 */
import { runProSearchFeature } from './features/proSearch.js';
import { runScrapeByUrlFeature } from './features/scrapeByUrl.js';
import { normalizeInput } from './normalizeInput.js';
import type { DatasetRecord, NormalizedInput, PaywallOutput, RunLogger, RunSummary } from './types.js';
import { LogMessages } from './utils/actorLog.js';
import { applyFreeTier, paywallOutput } from './utils/paywall.js';
import type { AngiClient } from './utils/angiClient.js';

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableProSearch) features.push('pro_search');
    if (input.enableProfileDetails) features.push('profile_details');
    if (input.enableReviews) features.push('reviews');
    if (input.enableLeadDetails) features.push('lead_details');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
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

/** Enabled checkboxes with empty required fields raise a clear feature-level error. */
export function validateInput(input: NormalizedInput): void {
    const collection = [input.enableProSearch, input.enableScrapeByUrl].filter(Boolean);
    if (!collection.length) {
        throw new Error(
            'No collection feature is enabled. Turn on Pro search (with at least one trade + city row) or Scrape By URL.',
        );
    }

    if (input.enableProSearch && !input.searchTasks.length) {
        throw new Error(
            'Pro search is enabled but no usable search rows are defined. Add at least one row with a trade and a US city + state (e.g. "Austin, TX"), or turn Pro search off and use Scrape By URL.',
        );
    }

    if (input.enableScrapeByUrl && !input.scrapeUrls.length) {
        throw new Error('Scrape By URL is enabled but the URL list is empty. Paste at least one business profile link.');
    }

    if (input.enableReviews && !input.enableProSearch && !input.enableScrapeByUrl) {
        throw new Error('Reviews need a source: turn on Pro search or Scrape By URL so there are businesses to read.');
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('Webhook URL must be a valid http or https address.');
    }
}

export async function runActor(
    rawInput: Record<string, unknown>,
    client: AngiClient,
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>,
    log: RunLogger,
): Promise<RunSummary> {
    const input = normalizeInput(rawInput as never);
    validateInput(input);

    // ── Free-tier gate: applied BEFORE any collection work or charging ───────
    const paywall = applyFreeTier(input.maxItems);
    input.maxItems = paywall.effectiveMaxItems;

    if (paywall.detected) {
        const tier = paywall.pricingTier ? `, tier: ${paywall.pricingTier}` : '';
        if (paywall.blocked) {
            log.warning(
                `This Actor requires a paid Apify plan${tier}. No data will be exported — ` +
                    'free accounts are not allowed to run it. Upgrade your Apify plan to access the data.',
            );
        } else if (paywall.limited) {
            log.warning(
                `Free tier active — results are capped at ${paywall.freeTierMaxItems} this run${tier}. ` +
                    'Upgrade to a paid Apify plan to get full, unlimited data.',
            );
        } else {
            log.info('Paying user — full output.');
        }
    } else {
        log.info('Local run detected — no platform caps applied.');
    }

    const paywallObj: PaywallOutput = paywallOutput(paywall);

    if (paywall.blocked) {
        return {
            totalPushed: 0,
            totalPros: 0,
            totalReviews: 0,
            tasksRequested: input.searchTasks.length,
            tasksCompleted: 0,
            profileDetailsEnabled: input.enableProfileDetails,
            reviewsEnabled: input.enableReviews,
            leadDetailsEnabled: input.enableLeadDetails,
            errors: [],
            spendingLimitReached: false,
            paywall: paywallObj,
        };
    }

    const enabled = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabled));

    if (input.webhookUrl) log.info(LogMessages.webhookOn(input.webhookFormat));
    if (input.enableLeadDetails) {
        log.info(LogMessages.leadDetailsOn(input.maxItems));
    } else {
        log.info(LogMessages.leadDetailsOff);
    }
    log.info(
        `Max records: ${input.maxItems}` +
            (input.enableProfileDetails
                ? ' — profile details are on; every business is still exported (adds a little extra time per business).'
                : '') +
            (input.enableReviews ? ` — up to ${input.maxReviewsPerBusiness} review(s) per business.` : ''),
    );

    let spendingLimitReached = false;
    let stopped = false;
    const errors: string[] = [];
    let totalPros = 0;
    let totalReviews = 0;

    const ctx = {
        state: {
            canContinue: () => !spendingLimitReached && !stopped,
            stop: () => {
                stopped = true;
            },
        },
        pushData: async (record: DatasetRecord, _dedupeKey?: string) => {
            if (spendingLimitReached || stopped) return false;
            const canContinue = await pushData(record, _dedupeKey);
            if (canContinue === false) {
                spendingLimitReached = true;
                log.info(LogMessages.spendingLimitReached);
            } else if (record.type === 'review') {
                totalReviews += 1;
            } else {
                totalPros += 1;
            }
            return canContinue;
        },
        log,
        webhook: { url: input.webhookUrl, format: input.webhookFormat },
    };

    let tasksCompleted = 0;

    try {
        if (input.enableProSearch && input.searchTasks.length && ctx.state.canContinue()) {
            await runProSearchFeature(input, client, ctx);
            tasksCompleted = input.searchTasks.length;
        }
        if (input.enableScrapeByUrl && input.scrapeUrls.length && ctx.state.canContinue()) {
            await runScrapeByUrlFeature(input, client, ctx);
        }
    } catch {
        // Fixed user-facing sentence only — never the raw error.
        errors.push('Part of the run could not be completed. Try again shortly.');
        log.error('Part of the run could not be completed. Try again shortly.');
    }

    const totalPushed = totalPros + totalReviews;
    log.info(LogMessages.runComplete(totalPushed));

    return {
        totalPushed,
        totalPros,
        totalReviews,
        tasksRequested: input.searchTasks.length,
        tasksCompleted,
        profileDetailsEnabled: input.enableProfileDetails,
        reviewsEnabled: input.enableReviews,
        leadDetailsEnabled: input.enableLeadDetails,
        errors,
        spendingLimitReached,
        paywall: paywallObj,
    };
}

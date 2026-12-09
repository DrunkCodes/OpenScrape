/**
 * Validate input, run the seller export, aggregate a run summary.
 * Streaming: every seller is pushed to the dataset the moment it is ready.
 * Multiple sources can be enabled in one run; they execute in order and each
 * is capped by its own max-sellers setting (plus the free-tier sample cap).
 */

import { runScraper, enrichDirectSellers } from './pipeline/pipeline.js';
import { buildSourcePlans, planToScraperInput } from './inputMapping.js';
import type { DatasetRecord, NormalizedInput, RunSummary, SellerRecord, SourceType } from './types.js';
import type { HttpClient } from './utils/httpClient.js';
import { getPaywall } from './utils/paywall.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { sendWebhook, flattenSeller } from './utils/webhook.js';

export function validateInput(input: NormalizedInput): void {
    if (
        (!input.keywordSearch.enabled || !input.keywordSearch.keywords.length) &&
        (!input.categoryRankings.enabled || !input.categoryRankings.category) &&
        (!input.listingUrls.enabled || !input.listingUrls.urls.length) &&
        (!input.sellerList.enabled || !input.sellerList.sellerIds.length) &&
        (!input.productLinks.enabled || !input.productLinks.asins.length)
    ) {
        throw new Error(
            'No source enabled. Turn on Keyword search (on by default) or at least one other source section and fill in its details.',
        );
    }

    if (input.keywordSearch.enabled && !input.keywordSearch.keywords.length) {
        throw new Error('Keyword search is enabled but no keywords were provided. Add at least one keyword.');
    }
    if (input.categoryRankings.enabled && !input.categoryRankings.category) {
        throw new Error('Category rankings is enabled but no category was provided. Enter a category path or node id.');
    }
    if (input.listingUrls.enabled && !input.listingUrls.urls.length) {
        throw new Error('Listing URLs is enabled but no URLs were provided.');
    }
    if (input.sellerList.enabled && !input.sellerList.sellerIds.length) {
        throw new Error('Seller list is enabled but no sellers were provided. Add seller profile URLs or seller IDs.');
    }
    if (input.productLinks.enabled && !input.productLinks.asins.length) {
        throw new Error('Product links is enabled but no valid product links or ASINs were provided.');
    }

    if (input.webhookUrl && !/^https?:\/\//i.test(input.webhookUrl)) {
        throw new Error('Webhook URL must be a valid http or https URL.');
    }
}

export type PushDataFn = (record: DatasetRecord) => Promise<boolean | void>;

export async function runActor(
    input: NormalizedInput,
    client: HttpClient,
    pushData: PushDataFn,
    log: { info: (m: string) => void; warning: (m: string) => void; error: (m: string) => void },
): Promise<RunSummary> {
    validateInput(input);

    // Apify Store free-tier gate: cap (or block) non-paying users. Runs after
    // input validation, before any collection work and before any charging.
    const paywall = getPaywall();
    const freeTierActive = paywall.detected && !paywall.isPaying;
    const freeCap = freeTierActive && paywall.mode === 'limit' ? paywall.maxItems : null;
    const blocked = freeTierActive && paywall.mode === 'block';

    if (paywall.detected) {
        const tier = paywall.pricingTier ? `, tier: ${paywall.pricingTier}` : '';
        if (paywall.isPaying) {
            log.info('Paying user — full output.');
        } else if (blocked) {
            log.warning(
                `This actor requires a paid Apify plan${tier}. No data was exported — free accounts cannot run it. ` +
                    'Upgrade your Apify plan to access the data.',
            );
        } else {
            log.warning(
                `Free Apify plan detected${tier} — this run is limited to ${paywall.maxItems} result(s). ` +
                    'Upgrade to a paid Apify plan to get full, unlimited data.',
            );
        }
    } else {
        log.info('Local development run — free-tier limits not applied.');
    }

    const errors: string[] = [];
    let spendingLimitReached = false;
    let exported = 0;
    let sellersWithEmail = 0;
    let sellersWithPhone = 0;
    let productsDiscovered = 0;
    const sourceCounts: Record<string, number> = {};

    const events = {
        onSeller: async (record: SellerRecord, sourceLabel: string) => {
            if (blocked || spendingLimitReached) return;
            const canContinue = await pushData(flattenSeller(record, exported + 1));
            if (input.webhookUrl) {
                await sendWebhook(record, exported + 1, input.webhookUrl, input.webhookFormat, log.warning);
            }
            exported += 1;
            sourceCounts[sourceLabel] = (sourceCounts[sourceLabel] ?? 0) + 1;
            if (record.allEmails.length) sellersWithEmail += 1;
            if (record.phone) sellersWithPhone += 1;
            if (canContinue === false) {
                spendingLimitReached = true;
                log.info('Spending limit for this run reached — stopping further collection to avoid unpaid work.');
            }
        },
        shouldContinue: () => !spendingLimitReached && !blocked,
    };

    const plans = buildSourcePlans(input);

    try {
        if (blocked) {
            log.info('No collection performed for this account type.');
        } else {
            for (const plan of plans) {
                if (spendingLimitReached) break;
                // Per-source budget, clamped by the free-tier sample when active.
                const perSourceBudget = freeCap !== null ? Math.max(0, freeCap - exported) : plan.maxSellers;
                if (freeCap !== null && perSourceBudget === 0) break;
                const effectiveMaxSellers = freeCap !== null
                    ? Math.min(plan.maxSellers, perSourceBudget)
                    : plan.maxSellers;
                log.info(`Starting source "${plan.foundViaLabel}" — target ${effectiveMaxSellers} seller(s)`);
                const scraperInput = planToScraperInput(plan, input);
                scraperInput.maxSellers = effectiveMaxSellers;
                const sourceLabel: SourceType = plan.directSellerIds.length
                    ? 'seller-list'
                    : (plan.foundViaLabel as SourceType);

                const result =
                    plan.directSellerIds.length > 0
                        ? await enrichDirectSellers(plan.directSellerIds, scraperInput, client, log, {
                              onSeller: (r) => events.onSeller(r, sourceLabel),
                              shouldContinue: events.shouldContinue,
                          })
                        : await runScraper(scraperInput, client, log, {
                              onSeller: (r) => events.onSeller(r, sourceLabel),
                              shouldContinue: events.shouldContinue,
                          });
                productsDiscovered += result.productsDiscovered;
            }
        }
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info('Spending limit for this run reached — export finished gracefully.');
        } else {
            errors.push(safeRunError(error));
            log.error(`Run failed: ${safeRunError(error)}`);
        }
    }

    return {
        enabledSources: plans.map((p) => p.foundViaLabel),
        sourceCounts,
        country: input.country,
        sellersExported: exported,
        sellersWithEmail,
        sellersWithPhone,
        productsDiscovered,
        paywall: {
            detected: paywall.detected,
            isPaying: paywall.isPaying,
            pricingTier: paywall.pricingTier,
            limited: freeTierActive && paywall.mode === 'limit',
            blocked,
            freeTierMaxItems: freeCap,
        },
        spendingLimitReached,
        errors,
    };
}

/** Fixed user-facing sentences only — raw errors never reach the summary. */
function safeRunError(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('enabled but no') || message.includes('No source enabled') || message.includes('must be a valid')) {
        return message; // our own validation messages are safe
    }
    if (message.includes('does not exist')) return 'The requested item does not exist.';
    if (message.includes('refused')) return 'The marketplace temporarily refused this run — rotating sessions and retrying.';
    if (message.includes('too long')) return 'The marketplace took too long to respond — retrying.';
    if (message.includes('network problem')) return 'A temporary network problem occurred — retrying.';
    return 'Something went wrong while collecting this run. Try again, or use a proxy.';
}

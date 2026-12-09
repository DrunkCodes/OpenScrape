import { runCrawl } from './features/crawl.js';
import { normalizeInput, validateInput, getEnabledModes } from './normalizeInput.js';
import type { ActorInput, FundingRecord, RunContext, RunSummary } from './types.js';
import type { NewsClient } from './utils/newsClient.js';
import { applyFreeTier } from './utils/paywall.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';

/** Outer push callback: return `false` when PPE budget is exhausted after a write. */
export type PushDataFn = (record: FundingRecord) => Promise<boolean | void>;

/**
 * Wrap push failures behind the secrecy rule: an interrupted stream must not
 * leak targets or hosts into logs, so only a fixed sentence is surfaced.
 */
function describePushFailure(): string {
    return 'A result could not be saved. The run continued with the remaining results.';
}

export async function runActor(
    rawInput: ActorInput,
    client: NewsClient,
    pushData: PushDataFn,
    log: RunContext['log'],
): Promise<RunSummary> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // Apify Store free-tier gate: cap (or block) non-paying users — hooked in
    // right after input validation, before any collection work or charging.
    const paywall = applyFreeTier(input.maxItems);
    input.maxItems = paywall.effectiveMaxItems;

    if (paywall.detected) {
        const tier = paywall.pricingTier ? `, tier: ${paywall.pricingTier}` : '';
        if (paywall.blocked) {
            log.warning(
                `This Actor requires a paid Apify plan${tier}. No data was exported — ` +
                    `free accounts are not allowed to run it. ` +
                    `Upgrade your Apify plan to access the data.`,
            );
        } else if (paywall.limited) {
            log.warning(
                `Free tier active — results are capped at ${paywall.freeTierMaxItems} per run${tier}. ` +
                    `Upgrade to a paid Apify plan to get full, unlimited data.`,
            );
        } else {
            log.info('Paying user — full output.');
        }
    }

    // Blocked free user (FREE_TIER_MODE=block): stop before any collection work.
    if (paywall.blocked) {
        return {
            modes: getEnabledModes(input),
            storiesRead: 0,
            companiesCollected: 0,
            maxItems: 0,
            webhookEnabled: Boolean(input.webhookUrl),
            webhookFormat: input.webhookFormat,
            spendingLimitReached: false,
            errors: [],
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

    const modes = getEnabledModes(input);
    log.info(`Collection modes: ${modes.join(', ')}.`);
    log.info(`Reading up to ${input.maxArticles} stories; dataset cap for this run: ${input.maxItems}.`);
    if (input.webhookUrl) {
        log.info(`Webhook enabled (${input.webhookFormat}) — records are saved to the dataset and also POSTed to your URL.`);
    }

    const ctx: RunContext = {
        pushData: async (record) => {
            try {
                return await pushData(record);
            } catch {
                log.warning(describePushFailure());
                return true;
            }
        },
        log,
    };

    let result = { companiesCollected: 0, storiesRead: 0, errors: [] as string[] };
    let spendingLimitReached = false;
    try {
        result = await runCrawl(client, input, ctx);
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            log.info('User spending limit reached — export finished gracefully.');
        } else {
            // Never forward the raw error — rebuild into a fixed sentence.
            const safe =
                error instanceof Error && /temporarily busy|unexpected status|unreadable response|network problem/.test(error.message)
                    ? error.message
                    : 'The run stopped early because a data source could not be reached. Try again shortly.';
            result.errors.push(safe);
            log.error(safe);
        }
    }

    return {
        modes,
        storiesRead: result.storiesRead,
        companiesCollected: result.companiesCollected,
        maxItems: input.maxItems,
        webhookEnabled: Boolean(input.webhookUrl),
        webhookFormat: input.webhookFormat,
        spendingLimitReached,
        errors: result.errors,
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

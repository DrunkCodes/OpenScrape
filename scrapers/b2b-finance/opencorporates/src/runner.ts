import type { ActorInput, DatasetRecord, PaywallInfo, RunActorResult, RunContext } from './types.js';
import type { OpenCorporatesClient } from './utils/openCorporatesClient.js';
import { getEnabledFeatures, normalizeInput, resolveCompanyTargets, validateInput } from './normalizeInput.js';
import { RunState } from './utils/runState.js';
import { runCompanySearch } from './features/companySearch.js';
import { runOfficerSearch } from './features/officerSearch.js';
import { runCompanyDetails } from './features/companyDetails.js';
import { runFilings } from './features/filings.js';
import { runOwnership } from './features/ownership.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { LogMessages } from './utils/actorLog.js';
import { applyFreeTier, FREE_TIER_MAX_ITEMS } from './utils/paywall.js';
import { sendWebhook } from './utils/webhook.js';
import { KEYWORD_CONCURRENCY } from './utils/concurrency.js';

export { validateInput, getEnabledFeatures };

export async function runActor(
    rawInput: ActorInput,
    client: OpenCorporatesClient,
    /** Returns false when the user's spending limit (or hard stop) is reached. */
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunContext['log'],
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // ── Free-tier paywall: evaluated after validation, before any collection ──
    const paywallApplied = applyFreeTier(input.maxItems);
    const maxItems = paywallApplied.effectiveMaxItems;
    const state = new RunState();

    const paywall: PaywallInfo = {
        detected: paywallApplied.detected,
        isPaying: paywallApplied.isPaying,
        pricingTier: paywallApplied.pricingTier,
        limited: paywallApplied.limited,
        blocked: paywallApplied.blocked,
        freeTierMaxItems: paywallApplied.freeTierMaxItems,
    };

    if (paywallApplied.detected) {
        if (paywallApplied.isPaying) {
            log.info('Paying user — full output.');
        } else if (paywallApplied.blocked) {
            log.warning(
                'This Actor requires a paid Apify plan. Upgrade your plan to access live OpenCorporates company data.',
            );
        } else if (paywallApplied.limited) {
            log.warning(
                `Free tier active — results capped at ${paywallApplied.freeTierMaxItems ?? FREE_TIER_MAX_ITEMS}. ` +
                    'Upgrade to a paid Apify plan for unlimited company data exports.',
            );
        }
    }

    // Blocked free user (FREE_TIER_MODE=block): stop before any collection work.
    if (paywallApplied.blocked) {
        return { totalPushed: 0, spendingLimitReached: false, paywall };
    }

    const enabled = getEnabledFeatures(input);
    const companies = resolveCompanyTargets(input);
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(LogMessages.region);
    log.info(LogMessages.parallelMode(KEYWORD_CONCURRENCY));
    if (companies.length) {
        log.info(`Company-level features will cover ${companies.length} company(ies).`);
    }
    if (input.webhookUrl) {
        log.info(LogMessages.webhookOn(input.webhookFormat));
    }

    const ctx: RunContext = {
        /**
         * Returns false only when the run must stop (spending limit / max items).
         * Duplicate keys return true (skip write, keep going).
         */
        pushData: async (record, dedupeKey) => {
            const slot = await state.claimSlot(maxItems, dedupeKey);
            if (slot === 'stop') return false;
            if (slot === 'skip') return true;

            const shouldContinue = await pushData(record);

            if (shouldContinue && input.webhookUrl) {
                // Fire-and-forget so parallel workers are not blocked on webhook latency
                void sendWebhook(record, input.webhookUrl, input.webhookFormat, log.warning);
            }

            if (!shouldContinue) {
                await state.requestStop();
                log.info(LogMessages.spendingLimitReached);
                return false;
            }

            return state.canContinue(maxItems);
        },
        log,
    };

    // Establish a connection once; all features reuse it.
    await client.warmUp();

    if (input.enableCompanySearch && (await state.canContinue(maxItems))) {
        await runCompanySearch(input, client, ctx, state, maxItems);
    }
    if (input.enableOfficerSearch && (await state.canContinue(maxItems))) {
        await runOfficerSearch(input, client, ctx, state, maxItems);
    }
    if (input.enableCompanyDetails && (await state.canContinue(maxItems))) {
        await runCompanyDetails(input, client, ctx, state, maxItems);
    }
    if (input.enableFilings && (await state.canContinue(maxItems))) {
        await runFilings(input, client, ctx, state, maxItems);
    }
    if (input.enableOwnership && (await state.canContinue(maxItems))) {
        await runOwnership(input, client, ctx, state, maxItems);
    }
    if (input.enableScrapeByUrl && (await state.canContinue(maxItems))) {
        await runScrapeByUrl(input, client, ctx, state, maxItems);
    }

    const totalPushed = await state.getTotalPushed();
    log.info(LogMessages.runComplete(totalPushed));

    // The stop signal is only set by a spending-limit callback; hitting maxItems
    // (user caps or the free-tier cap) is a normal completion.
    const stoppedByLimit = await state.getShouldStop();

    return {
        totalPushed,
        spendingLimitReached: stoppedByLimit,
        paywall,
    };
}

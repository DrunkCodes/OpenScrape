import type { ActorInput, DatasetRecord, PaywallInfo, RunActorResult, RunContext } from './types.js';
import type { CompaniesHouseClient } from './utils/companiesHouseClient.js';
import { getEnabledFeatures, normalizeInput, resolveCompanyTargets, validateInput } from './normalizeInput.js';
import { RunState } from './utils/runState.js';
import { runCompanySearch } from './features/companySearch.js';
import { runCompanyDetails } from './features/companyDetails.js';
import { runOfficers } from './features/officers.js';
import { runFilingHistory } from './features/filingHistory.js';
import { runChargesAndInsolvency } from './features/chargesInsolvency.js';
import { runSignificantControl } from './features/significantControl.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { LogMessages } from './utils/actorLog.js';
import { applyFreeTier, FREE_TIER_MAX_ITEMS } from './utils/paywall.js';
import { sendWebhook } from './utils/webhook.js';
import { KEYWORD_CONCURRENCY } from './utils/concurrency.js';

export { validateInput, getEnabledFeatures };

export async function runActor(
    rawInput: ActorInput,
    client: CompaniesHouseClient,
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
                'This Actor requires a paid Apify plan. Upgrade your plan to access live Companies House company data.',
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

    // Always show how a one-sentence brief was read, before any collection.
    if (input.customerBriefApplied) {
        if (input.customerBriefNotes.length) {
            log.info(LogMessages.briefRead);
            for (const note of input.customerBriefNotes) log.info(note);
        } else {
            log.warning(LogMessages.briefUnclear);
        }
    }
    for (const note of input.runNotes ?? []) log.info(note);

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

    // Establish a session once; all features reuse it.
    await client.warmUp();

    if ((input.enableIndustrySearch || input.enableNameSearch) && (await state.canContinue(maxItems))) {
        await runCompanySearch(input, client, ctx, state, maxItems);
    }
    if (input.enableCompanyDetails && (await state.canContinue(maxItems))) {
        await runCompanyDetails(input, client, ctx, state, maxItems);
    }
    if (input.enableOfficers && (await state.canContinue(maxItems))) {
        await runOfficers(input, client, ctx, state, maxItems);
    }
    if (input.enableFilingHistory && (await state.canContinue(maxItems))) {
        await runFilingHistory(input, client, ctx, state, maxItems);
    }
    if (input.enableCharges && (await state.canContinue(maxItems))) {
        await runChargesAndInsolvency(input, client, ctx, state, maxItems);
    }
    if (input.enableSignificantControl && (await state.canContinue(maxItems))) {
        await runSignificantControl(input, client, ctx, state, maxItems);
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

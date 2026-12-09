import type { ActorInput, DatasetRecord, RunActorResult, PaywallInfo, RunContext } from './types.js';
import type { PolymarketClient } from './utils/polymarketClient.js';
import { normalizeInput } from './normalizeInput.js';
import { RunState } from './utils/runState.js';
import { runMarketSearch } from './features/marketSearch.js';
import { runMarketDetails } from './features/marketDetails.js';
import { runMarketTrades } from './features/marketTrades.js';
import { runWalletActivity } from './features/walletActivity.js';
import { runWalletPositions } from './features/walletPositions.js';
import { runWalletProfile } from './features/walletProfile.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { LogMessages } from './utils/actorLog.js';
import { applyFreeTier, FREE_TIER_MAX_ITEMS } from './utils/paywall.js';
import { DEFAULT_RUN_MAX_ITEMS } from './normalizeInput.js';
import { sendWebhook } from './utils/webhook.js';
import { KEYWORD_CONCURRENCY } from './utils/concurrency.js';

const POLYMARKET_URL_RE = /polymarket\.com/i;
const WALLET_RE = /^0x[a-fA-F0-9]{40}$/;

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

export function validateInput(input: ActorInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error(
            'No features enabled. Enable at least one feature checkbox (Market Search, Market Details, Live Trades, Wallet Activity, Open Positions, Trader Profile, or Scrape By URL).',
        );
    }

    if (
        input.enableMarketSearch !== false &&
        !input.enableMarketDetails &&
        !input.enableMarketTrades &&
        !input.enableWalletActivity &&
        !input.enableWalletPositions &&
        !input.enableWalletProfile &&
        !input.enableScrapeByUrl
    ) {
        const queries = input.searchQueries?.length
            ? input.searchQueries
            : input.searchQuery?.trim()
              ? [input.searchQuery.trim()]
              : [];
        if (!queries.length) {
            throw new Error('Market Search is enabled but searchQueries is empty. Add at least one query, e.g. "bitcoin".');
        }
    }

    if (input.enableMarketDetails && !input.marketSlugs?.length && !input.conditionIds?.length && !input.marketUrls?.length) {
        throw new Error('Market Details is enabled but marketSlugs, conditionIds, and marketUrls are all empty.');
    }

    if (input.enableMarketTrades && !input.conditionIds?.length) {
        const searchWillSupply = input.enableMarketSearch && (
            (input.searchQueries?.length ?? 0) > 0 || (input.searchQuery?.trim() ? true : false)
        );
        if (!searchWillSupply) {
            throw new Error('Live Trades is enabled but conditionIds is empty. Add condition IDs, or enable Market Search so the run discovers markets automatically.');
        }
    }

    if (input.enableWalletActivity && !input.walletAddresses?.length) {
        throw new Error('Wallet Activity is enabled but walletAddresses is empty.');
    }

    if (input.enableWalletPositions && !input.walletAddresses?.length) {
        throw new Error('Open Positions is enabled but walletAddresses is empty.');
    }

    if (input.enableWalletProfile && !input.walletAddresses?.length) {
        throw new Error('Trader Profile is enabled but walletAddresses is empty.');
    }

    if (input.enableScrapeByUrl) {
        const urls = input.scrapeUrls ?? [];
        if (!urls.length) {
            throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
        }
        for (const url of urls) {
            if (!POLYMARKET_URL_RE.test(url)) {
                throw new Error(`Invalid Polymarket URL: ${url}`);
            }
        }
    }

    for (const w of input.walletAddresses ?? []) {
        if (w.trim() && !WALLET_RE.test(w.trim())) {
            throw new Error(`Invalid wallet address: ${w}. Expected a 0x address with 40 hex characters.`);
        }
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export function getEnabledFeatures(input: ActorInput): string[] {
    const features: string[] = [];
    if (input.enableMarketSearch) features.push('market_search');
    if (input.enableMarketDetails) features.push('market_details');
    if (input.enableMarketTrades) features.push('market_trades');
    if (input.enableWalletActivity) features.push('wallet_activity');
    if (input.enableWalletPositions) features.push('wallet_positions');
    if (input.enableWalletProfile) features.push('wallet_profile');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    return features;
}

export async function runActor(
    rawInput: ActorInput,
    client: PolymarketClient,
    /** Returns false when user spending limit (or hard stop) is reached. */
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunContext['log'],
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // ── Free-tier paywall: evaluate before any data collection ──
    // Run volume is controlled per feature section; this is only a safety
    // ceiling (the free-tier cap still clamps it for non-paying users).
    const paywallApplied = applyFreeTier(DEFAULT_RUN_MAX_ITEMS);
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
            log.warning('This Actor requires a paid Apify plan. Upgrade your plan to access live Polymarket data.');
        } else if (paywallApplied.limited) {
            log.warning(
                `Free tier active — results capped at ${paywallApplied.freeTierMaxItems ?? FREE_TIER_MAX_ITEMS}. Upgrade to a paid Apify plan for unlimited prediction-market exports.`,
            );
        }
    }

    // Blocked free user (FREE_TIER_MODE=block): return an empty summary immediately.
    if (paywallApplied.blocked) {
        return { totalPushed: 0, spendingLimitReached: false, paywall };
    }

    const enabled = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(LogMessages.parallelMode(KEYWORD_CONCURRENCY));
    if (input.webhookUrl) {
        log.info(LogMessages.webhookOn(input.webhookFormat ?? 'json'));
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
                void sendWebhook(record, input.webhookUrl, input.webhookFormat ?? 'json', log.warning);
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

    // Markets discovered by search cascade into Live Trades when the user
    // enabled it without pasting condition IDs (one-click Console runs).
    const discoveredCids: string[] = [];

    if (input.enableMarketSearch && (await state.canContinue(maxItems))) {
        await runMarketSearch(input, client, ctx, state, maxItems, discoveredCids);
    }
    if (input.enableMarketTrades && !input.conditionIds?.length && discoveredCids.length) {
        input.conditionIds = [...new Set(discoveredCids)];
        log.info(`Live Trades: no condition IDs provided — using ${input.conditionIds.length} market(s) found by Market Search.`);
    }
    if (input.enableMarketDetails && (await state.canContinue(maxItems))) {
        await runMarketDetails(input, client, ctx, state, maxItems);
    }
    if (input.enableMarketTrades && (await state.canContinue(maxItems))) {
        await runMarketTrades(input, client, ctx, state, maxItems);
    }
    if (input.enableWalletActivity && (await state.canContinue(maxItems))) {
        await runWalletActivity(input, client, ctx, state, maxItems);
    }
    if (input.enableWalletPositions && (await state.canContinue(maxItems))) {
        await runWalletPositions(input, client, ctx, state, maxItems);
    }
    if (input.enableWalletProfile && (await state.canContinue(maxItems))) {
        await runWalletProfile(input, client, ctx, state, maxItems);
    }
    if (input.enableScrapeByUrl && (await state.canContinue(maxItems))) {
        await runScrapeByUrl(input, client, ctx, state, maxItems);
    }

    const totalPushed = await state.getTotalPushed();
    log.info(LogMessages.runComplete(totalPushed));

    // The run stop signal is only set by a spending-limit callback; hitting
    // maxItems (user-requested cap or free-tier cap) is a normal completion.
    const stoppedByLimit = await state.getShouldStop();

    return {
        totalPushed,
        spendingLimitReached: stoppedByLimit,
        paywall,
    };
}

import type { ActorInput, DatasetRecord, RunActorResult, PaywallInfo, RunContext } from './types.js';
import type { CoinGeckoClient } from './utils/coingeckoClient.js';
import { normalizeInput } from './normalizeInput.js';
import { RunState } from './utils/runState.js';
import { runTopCoins } from './features/topCoins.js';
import { runCoinSearch } from './features/coinSearch.js';
import { runCoinDetails } from './features/coinDetails.js';
import { runTrending } from './features/trending.js';
import { runExchanges } from './features/exchanges.js';
import { runScrapeByUrl, isCoinGeckoUrl } from './features/scrapeByUrl.js';
import { LogMessages } from './utils/actorLog.js';
import { applyFreeTier } from './utils/paywall.js';
import { DEFAULT_RUN_MAX_ITEMS } from './normalizeInput.js';
import { sendWebhook } from './utils/webhook.js';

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
        throw new Error('No features enabled. Enable at least one feature checkbox (Top Coins, Coin Search, Coin Details, Trending, Exchanges, or Scrape By URL).');
    }

    if (input.enableTopCoins !== false && !input.enableCoinSearch && !input.enableCoinDetails
        && !input.enableTrending && !input.enableExchanges && !input.enableScrapeByUrl) {
        // Top Coins is the default feature — it needs no extra fields.
    }

    if (input.enableCoinSearch && !input.searchQueries?.length) {
        throw new Error('Coin Search is enabled but searchQueries is empty. Add at least one query, e.g. "bitcoin".');
    }

    if (input.enableCoinDetails && !input.coinIds?.length && !input.coinUrls?.length) {
        throw new Error('Coin Details is enabled but coinIds and coinUrls are both empty.');
    }

    if (input.enableScrapeByUrl) {
        const urls = input.scrapeUrls ?? [];
        if (!urls.length) {
            throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
        }
        for (const url of urls) {
            if (!isCoinGeckoUrl(url)) {
                throw new Error(`Invalid CoinGecko URL: ${url}`);
            }
        }
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export function getEnabledFeatures(input: ActorInput): string[] {
    const features: string[] = [];
    if (input.enableTopCoins) features.push('top_coins');
    if (input.enableCoinSearch) features.push('coin_search');
    if (input.enableCoinDetails) features.push('coin_details');
    if (input.enableTrending) features.push('trending');
    if (input.enableExchanges) features.push('exchanges');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    return features;
}

export async function runActor(
    rawInput: ActorInput,
    client: CoinGeckoClient,
    /** Returns false when user spending limit (or hard stop) is reached. */
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunContext['log'],
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    // ── Free-tier paywall: evaluate before any data collection ──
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
            log.warning('This Actor requires a paid Apify plan. Upgrade your plan to access live CoinGecko market data.');
        } else if (paywallApplied.limited) {
            log.warning(`Free tier active — results capped at 2. Upgrade to a paid Apify plan for unlimited crypto market exports.`);
        }
    }

    // Blocked free user (FREE_TIER_MODE=block): return an empty summary immediately.
    if (paywallApplied.blocked) {
        return { totalPushed: 0, spendingLimitReached: false, paywall };
    }

    const enabled = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(LogMessages.region((input.vsCurrency ?? 'usd').toUpperCase()));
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

    if (input.enableTopCoins && (await state.canContinue(maxItems))) {
        await runTopCoins(input, client, ctx, state, maxItems);
    }
    if (input.enableCoinSearch && (await state.canContinue(maxItems))) {
        await runCoinSearch(input, client, ctx, state, maxItems);
    }
    if (input.enableCoinDetails && (await state.canContinue(maxItems))) {
        await runCoinDetails(input, client, ctx, state, maxItems);
    }
    if (input.enableTrending && (await state.canContinue(maxItems))) {
        await runTrending(input, client, ctx, state, maxItems);
    }
    if (input.enableExchanges && (await state.canContinue(maxItems))) {
        await runExchanges(input, client, ctx, state, maxItems);
    }
    if (input.enableScrapeByUrl && (await state.canContinue(maxItems))) {
        await runScrapeByUrl(input, client, ctx, state, maxItems);
    }

    const totalPushed = await state.getTotalPushed();
    log.info(LogMessages.runComplete(totalPushed));

    const stoppedByLimit = await state.getShouldStop();

    return {
        totalPushed,
        spendingLimitReached: stoppedByLimit,
        paywall,
    };
}

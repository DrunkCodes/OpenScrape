import type { ActorInput, DatasetRecord, RunActorResult, PaywallInfo, RunContext } from './types.js';
import type { GooglePlayClient } from './utils/googlePlayClient.js';
import { extractAppId } from './utils/googlePlayClient.js';
import { normalizeInput } from './normalizeInput.js';
import { RunState } from './utils/runState.js';
import { runAppSearch } from './features/appSearch.js';
import { runTopCharts } from './features/topCharts.js';
import { runAppDetails } from './features/appDetails.js';
import { runDeveloperApps } from './features/developerApps.js';
import { runSimilarApps } from './features/similarApps.js';
import { runAppReviews } from './features/appReviews.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { LogMessages } from './utils/actorLog.js';
import { applyFreeTier, FREE_TIER_MAX_ITEMS } from './utils/paywall.js';
import { DEFAULT_RUN_MAX_ITEMS } from './normalizeInput.js';
import { sendWebhook } from './utils/webhook.js';
import { KEYWORD_CONCURRENCY } from './utils/concurrency.js';

const PLAY_URL_RE = /play\.google\.com\/store/i;

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

function collectAppIds(urls: string[] | undefined, ids: string[] | undefined): string[] {
    const out: string[] = [];
    for (const id of ids ?? []) {
        if (id.trim()) out.push(id.trim());
    }
    for (const url of urls ?? []) {
        const appId = extractAppId(url.trim());
        if (appId) out.push(appId);
    }
    return out;
}

export function validateInput(input: ActorInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox (App Search, Top Charts, App Details, Developer Apps, Similar Apps, Reviews, or Scrape By URL).');
    }

    const onlySearchOn = input.enableAppSearch !== false
        && !input.enableTopCharts && !input.enableAppDetails && !input.enableDeveloperApps
        && !input.enableSimilarApps && !input.enableReviews && !input.enableScrapeByUrl;
    if (onlySearchOn) {
        const queries = input.searchQueries?.length
            ? input.searchQueries
            : input.searchQuery?.trim()
              ? [input.searchQuery.trim()]
              : [];
        if (!queries.length) {
            throw new Error('App Search is enabled but searchQueries is empty. Add at least one query, e.g. "spotify".');
        }
    }

    if (input.enableTopCharts) {
        if (!input.chartCollections?.length) {
            throw new Error('Top Charts is enabled but chartCollections is empty. Select at least one chart, e.g. "top_free".');
        }
        const valid = new Set(['top_free', 'top_paid', 'top_grossing']);
        for (const collection of input.chartCollections) {
            if (!valid.has(collection)) {
                throw new Error(`Invalid chart collection: "${collection}". Use one of: top_free, top_paid, top_grossing.`);
            }
        }
    }

    if (input.enableAppDetails && !collectAppIds(input.appUrls, input.appIds).length) {
        throw new Error('App Details is enabled but appUrls and appIds are both empty.');
    }

    if (input.enableDeveloperApps && ![...(input.developerIds ?? []), ...(input.developerUrls ?? [])].some((v) => v.trim())) {
        throw new Error('Developer Apps is enabled but developerIds and developerUrls are both empty.');
    }

    if (input.enableSimilarApps && !collectAppIds(input.similarAppUrls, input.similarAppIds).length) {
        throw new Error('Similar Apps is enabled but similarAppIds and similarAppUrls are both empty.');
    }

    if (input.enableReviews && !collectAppIds(input.reviewUrls, input.reviewAppIds).length) {
        throw new Error('Reviews is enabled but reviewAppIds and reviewUrls are both empty.');
    }

    if (input.enableScrapeByUrl) {
        const urls = input.scrapeUrls ?? [];
        if (!urls.length) {
            throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
        }
        for (const url of urls) {
            if (!PLAY_URL_RE.test(url)) {
                throw new Error(`Invalid Google Play URL: ${url}`);
            }
        }
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export function getEnabledFeatures(input: ActorInput): string[] {
    const features: string[] = [];
    if (input.enableAppSearch) features.push('app_search');
    if (input.enableTopCharts) features.push('top_charts');
    if (input.enableAppDetails) features.push('app_details');
    if (input.enableDeveloperApps) features.push('developer_apps');
    if (input.enableSimilarApps) features.push('similar_apps');
    if (input.enableReviews) features.push('app_reviews');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    return features;
}

export async function runActor(
    rawInput: ActorInput,
    client: GooglePlayClient,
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
            log.warning('This Actor requires a paid Apify plan. Upgrade your plan to access live Google Play app data.');
        } else if (paywallApplied.limited) {
            log.warning(`Free tier active — results capped at ${paywallApplied.freeTierMaxItems ?? FREE_TIER_MAX_ITEMS}. Upgrade to a paid Apify plan for unlimited app exports.`);
        }
    }

    // Blocked free user (FREE_TIER_MODE=block): return an empty summary immediately.
    if (paywallApplied.blocked) {
        return { totalPushed: 0, spendingLimitReached: false, paywall };
    }

    const enabled = getEnabledFeatures(input);
    log.info(LogMessages.featuresEnabled(enabled));
    log.info(LogMessages.region((input.country ?? 'US').toUpperCase(), (input.language ?? 'en').toLowerCase()));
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

    if (input.enableAppSearch && (await state.canContinue(maxItems))) {
        await runAppSearch(input, client, ctx, state, maxItems);
    }
    if (input.enableTopCharts && (await state.canContinue(maxItems))) {
        await runTopCharts(input, client, ctx, state, maxItems);
    }
    if (input.enableAppDetails && (await state.canContinue(maxItems))) {
        await runAppDetails(input, client, ctx, state, maxItems);
    }
    if (input.enableDeveloperApps && (await state.canContinue(maxItems))) {
        await runDeveloperApps(input, client, ctx, state, maxItems);
    }
    if (input.enableSimilarApps && (await state.canContinue(maxItems))) {
        await runSimilarApps(input, client, ctx, state, maxItems);
    }
    if (input.enableReviews && (await state.canContinue(maxItems))) {
        await runAppReviews(input, client, ctx, state, maxItems);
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

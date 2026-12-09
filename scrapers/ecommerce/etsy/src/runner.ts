import type { ActorInput, DatasetRecord, EtsyCollector, RunActorResult, RunContext } from './types.js';
import { normalizeInput, DEFAULT_RUN_MAX_ITEMS } from './normalizeInput.js';
import { applyFreeTier } from './utils/paywall.js';
import { LogMessages } from './utils/actorLog.js';
import { InputValidationError, safeErrorMessage } from './utils/safeLog.js';
import { cleanEtsyUrl } from './utils/mapping.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { WebhookQueue } from './utils/webhook.js';
import { RunState } from './utils/runState.js';
import { runListingSearch } from './features/listingSearch.js';
import { runListingDetails } from './features/listingDetails.js';
import { runSellerListings } from './features/sellerListings.js';
import { runSellerProfile } from './features/sellerProfile.js';
import { runSoldHistory } from './features/soldHistory.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
const FEATURES = [
    ['enableListingSearch', 'listing_search', runListingSearch], ['enableListingDetails', 'listing_details', runListingDetails],
    ['enableSellerListings', 'seller_listings', runSellerListings], ['enableSellerProfile', 'seller_profile', runSellerProfile],
    ['enableSoldHistory', 'sold_history', runSoldHistory], ['enableScrapeByUrl', 'scrape_by_url', runScrapeByUrl],
] as const;
export function validateInput(input: ActorInput): void {
    const fail = (message: string): never => { throw new InputValidationError(message); };
    if (!FEATURES.some(([flag]) => input[flag])) fail('Enable at least one feature checkbox.');
    if (input.enableListingSearch && !input.searchKeywords?.length) fail('Listing Search is enabled but searchKeywords is empty. Add at least one keyword.');
    if (input.enableListingDetails && !input.listingUrls?.length && !input.listingIds?.length) fail('Listing Details is enabled but listingUrls and listingIds are empty.');
    for (const [flag, title] of [['enableSellerListings', 'Shop Inventory'], ['enableSellerProfile', 'Seller Profile'], ['enableSoldHistory', 'Sold History']] as const) {
        if (input[flag] && !input.sellerShopNames?.length) fail(`${title} is enabled but sellerShopNames is empty.`);
    }
    if (input.enableScrapeByUrl && !input.scrapeUrls?.length) fail('Scrape By URL is enabled but scrapeUrls is empty.');
    for (const name of input.sellerShopNames ?? []) if (!/^[A-Za-z0-9]{1,64}$/.test(name)) fail('sellerShopNames must contain Etsy shop names, not addresses.');
    for (const id of input.listingIds ?? []) if (!/^\d+$/.test(id)) fail('listingIds must contain numeric Etsy listing IDs.');
    for (const [key, urls] of [['listingUrls', input.listingUrls], ['scrapeUrls', input.scrapeUrls]] as const) for (const value of urls ?? []) {
        try {
            const url = cleanEtsyUrl(value); const path = new URL(url).pathname;
            const valid = key === 'listingUrls' ? /\/(?:listing)\/\d+(?:\/[^/]+)?\/?$/.test(path) : /\/(?:listing\/\d+(?:\/[^/]+)?|shop\/[A-Za-z0-9]+(?:\/sold)?|market\/[^/]+)\/?$/.test(path);
            if (!valid) fail(`${key} must contain supported Etsy listing, shop, or market addresses.`);
        } catch { fail(`${key} must contain supported Etsy addresses.`); }
    }
    for (const key of ['searchMaxResults', 'sellerMaxListings', 'soldMaxItems', 'scrapeMaxResults'] as const) {
        const value = input[key]; if (value !== undefined && (!Number.isInteger(value) || value < 1 || value > 100_000)) fail(`${key} must be an integer between 1 and 100000.`);
    }
    for (const key of ['searchMinPrice', 'searchMaxPrice'] as const) if (input[key] !== undefined && (!Number.isFinite(input[key]) || input[key]! < 0)) fail(`${key} must be a nonnegative number.`);
    if (input.searchMinPrice !== undefined && input.searchMaxPrice !== undefined && input.searchMinPrice > input.searchMaxPrice) fail('searchMinPrice must not exceed searchMaxPrice.');
    if (input.etsyApiKey !== undefined && !/^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/.test(input.etsyApiKey)) fail('etsyApiKey must look like keystring:secret from your Etsy app.');
    if (!['US', 'UK', 'GB', 'CA', 'AU'].includes(input.country ?? 'US')) fail('country must be US, UK, GB, CA, or AU.');
    if (!['relevance', 'newest', 'price_low_to_high', 'price_high_to_low'].includes(input.searchSort ?? 'relevance')) fail('searchSort is invalid.');
    if (!['json', 'slack'].includes(input.webhookFormat ?? 'json')) fail('webhookFormat must be json or slack.');
    if (input.webhookUrl) { try { const url = new URL(input.webhookUrl); if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) fail('webhookUrl must be a valid delivery address.'); } catch { fail('webhookUrl must be a valid delivery address.'); } }
}
export async function runActor(rawInput: ActorInput, client: EtsyCollector, pushData: (record: DatasetRecord) => Promise<boolean>, log: RunContext['log']): Promise<RunActorResult> {
    const input = normalizeInput(rawInput); validateInput(input);
    const applied = applyFreeTier(DEFAULT_RUN_MAX_ITEMS);
    const { effectiveMaxItems, ...paywall } = applied;
    const summary: RunActorResult = { totalPushed: 0, spendingLimitReached: false, paywall, featureCounts: {}, failedTasks: 0 };
    if (paywall.detected) log[paywall.isPaying ? 'info' : 'warning'](paywall.isPaying ? LogMessages.paying : paywall.blocked ? LogMessages.blocked : LogMessages.limited(paywall.freeTierMaxItems ?? 2));
    if (paywall.blocked) return summary;
    const state = new RunState(); const webhooks = new WebhookQueue(input.webhookUrl, input.webhookFormat ?? 'json', log.warning);
    // Serialize writes/charges so parallel enrichment cannot overrun budgets.
    let chain = Promise.resolve();
    const ctx: RunContext = {
        log, canContinue: () => state.canContinue(effectiveMaxItems), remaining: async () => effectiveMaxItems - await state.getTotalPushed(),
        pushData: (record, key) => {
            const task = chain.then(async () => {
                const slot = await state.claimSlot(effectiveMaxItems, key);
                if (slot === 'stop') return false; if (slot === 'skip') return true;
                let keepGoing: boolean;
                try { keepGoing = await pushData(record); }
                catch (error) {
                    if (!(error instanceof SpendingLimitReachedError)) { await state.requestStop(); throw error; }
                    summary.spendingLimitReached = true; await state.requestStop(); return false;
                }
                summary.totalPushed += 1;
                summary.featureCounts[record.featureType] = (summary.featureCounts[record.featureType] ?? 0) + 1;
                webhooks.send(record);
                if (!keepGoing) { summary.spendingLimitReached = true; await state.requestStop(); log.info(LogMessages.spendingLimitReached); return false; }
                return state.canContinue(effectiveMaxItems);
            });
            chain = task.then(() => undefined, () => undefined); return task;
        },
    };
    try {
        await client.warmUp();
        for (const [flag, feature, run] of FEATURES) {
            if (!input[flag] || !await ctx.canContinue()) continue;
            log.info(`Collecting ${feature.replace(/_/g, ' ')}.`);
            try { await run(input, client, ctx); }
            catch (error) { summary.failedTasks += 1; log.warning(safeErrorMessage(error)); }
        }
    } catch (error) { summary.failedTasks += 1; log.warning(safeErrorMessage(error)); }
    finally { await webhooks.drain(); try { await client.close(); } catch { log.warning(safeErrorMessage(null)); } }
    log.info(LogMessages.complete(summary.totalPushed)); return summary;
}

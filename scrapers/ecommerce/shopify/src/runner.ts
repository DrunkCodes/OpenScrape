/**
 * Shopify Real-Time Data Scraper — Runner
 */

import type {
    DatasetRecord,
    EnrichedShopifyStore,
    NormalizedInput,
    RunContext,
    ShopifyStore,
} from './types.js';
import type { ShopifyClient } from './utils/client.js';
import { mapWithConcurrency } from './utils/concurrency.js';
import { InputValidationError } from './utils/errorHygiene.js';
import { safeFailureMessage } from './utils/errorHygiene.js';
import { discoverStores, discoverByKeyword } from './utils/searchDiscovery.js';
import { enrichStore } from './utils/storeEnrichment.js';
import { SpendingLimitReachedError } from './utils/spendingLimitGuard.js';

const TASK_CONCURRENCY = 2;
const ENRICH_CONCURRENCY = 5;

export function validateInput(input: NormalizedInput): void {
    const hasSearch = (input.enableDirectoryBrowse || input.enableKeywordSearch) && input.searchTasks.length > 0;
    const hasDirect = input.enableStoreDetails && input.storeUrls.length > 0;

    if (!hasSearch && !hasDirect) {
        throw new InputValidationError(
            'No search tasks or store URLs were provided. Add at least one search task, or turn on direct store URL lookup.',
        );
    }
}

export interface RunActorResult {
    totalPushed: number;
    stoppedReason: 'completed' | 'max_items';
}

function formatRecord(
    store: ShopifyStore | EnrichedShopifyStore,
    featureType: DatasetRecord['featureType'],
    taskLabel: string | null,
): DatasetRecord {
    const enriched = store as EnrichedShopifyStore;
    const name = enriched.storeName || enriched.name || 'Shopify Store';

    return {
        featureType,
        name,
        storeName: name,
        storeUrl: enriched.storeUrl,
        description: enriched.description ?? null,
        category: enriched.category ?? null,
        tags: enriched.tags ?? [],
        country: enriched.country ?? null,
        productsCount: enriched.productsCount ?? null,
        avgPrice: enriched.avgPrice ?? null,
        email: enriched.email ?? enriched.contact?.email ?? null,
        emails: enriched.emails ?? (enriched.contact?.email ? [enriched.contact.email] : []),
        phone: enriched.phone ?? enriched.contact?.phone ?? null,
        phones: enriched.phones ?? (enriched.contact?.phone ? [enriched.contact.phone] : []),
        instagram: enriched.instagram ?? enriched.socials?.instagram ?? null,
        facebook: enriched.facebook ?? enriched.socials?.facebook ?? null,
        tiktok: enriched.tiktok ?? enriched.socials?.tiktok ?? null,
        twitter: enriched.twitter ?? enriched.socials?.twitter ?? null,
        youtube: enriched.youtube ?? enriched.socials?.youtube ?? null,
        linkedin: enriched.linkedin ?? enriched.socials?.linkedin ?? null,
        pinterest: enriched.pinterest ?? enriched.socials?.pinterest ?? null,
        theme: enriched.theme ?? null,
        apps: enriched.apps ?? [],
        isShopify: (enriched.isShopify as boolean | null) ?? null,
        currency: (enriched.currency as string | null) ?? null,
        trueProductsCount: (enriched.trueProductsCount as number | null) ?? null,
        trueCollectionsCount: (enriched.trueCollectionsCount as number | null) ?? null,
        priceMin: (enriched.priceMin as number | null) ?? null,
        priceMax: (enriched.priceMax as number | null) ?? null,
        priceAvg: (enriched.priceAvg as number | null) ?? null,
        compareAtRate: (enriched.compareAtRate as number | null) ?? null,
        avgDiscountPct: (enriched.avgDiscountPct as number | null) ?? null,
        outOfStockRate: (enriched.outOfStockRate as number | null) ?? null,
        newArrivals30d: (enriched.newArrivals30d as number | null) ?? null,
        catalogComplete: (enriched.catalogComplete as boolean) ?? false,
        bestSellers: (enriched.bestSellers as DatasetRecord['bestSellers']) ?? [],
        newArrivals: (enriched.newArrivals as DatasetRecord['newArrivals']) ?? [],
        topDiscounts: (enriched.topDiscounts as DatasetRecord['topDiscounts']) ?? [],
        catalogIntelComplete: (enriched.catalogIntelComplete as boolean) ?? false,
        leadDetailsComplete: enriched.leadDetailsComplete ?? false,
        searchTaskLabel: taskLabel,
        scrapedAt: enriched.scrapedAt || new Date().toISOString(),
    };
}

export async function runActor(
    input: NormalizedInput,
    client: ShopifyClient,
    ctx: RunContext,
    options: { onProgress?: (pushed: number) => void } = {},
): Promise<RunActorResult> {
    const log = ctx.log;
    let totalPushed = 0;
    let spendingLimitReached = false;
    let stopped: 'completed' | 'max_items' = 'completed';
    const seen = new Set<string>();

    const slotsLeft = (): boolean => totalPushed < input.maxItems && !spendingLimitReached;

    const pushOne = async (record: DatasetRecord): Promise<boolean> => {
        if (!slotsLeft()) return false;
        const ok = await ctx.pushData(record);
        if (ok === false) {
            spendingLimitReached = true;
            throw new SpendingLimitReachedError();
        }
        totalPushed += 1;
        options.onProgress?.(totalPushed);
        if (totalPushed >= input.maxItems) {
            stopped = 'max_items';
        }
        return true;
    };

    const enrichAndPush = async (
        store: ShopifyStore,
        featureType: DatasetRecord['featureType'],
        taskLabel: string | null,
    ): Promise<boolean> => {
        if (!slotsLeft()) return false;
        try {
            let enriched: EnrichedShopifyStore = { ...store };
            if (input.enableLeadDetails || input.enrichCatalogIntel) {
                enriched = await enrichStore(store, client, {
                    enrichSocials: input.enrichSocials,
                    enrichContact: input.enrichContact,
                    enrichThemeApps: input.enrichThemeApps,
                    enrichCatalogIntel: input.enrichCatalogIntel,
                });
                enriched.leadDetailsComplete = true;
            }
            const record = formatRecord(enriched, featureType, taskLabel);
            return await pushOne(record);
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            const record = formatRecord(store, featureType, taskLabel);
            return await pushOne(record);
        }
    };

    // 1. Process direct store URLs
    if (input.enableStoreDetails && input.storeUrls.length > 0) {
        log.info(`Processing ${input.storeUrls.length} provided store URL(s)...`);
        await mapWithConcurrency(input.storeUrls, ENRICH_CONCURRENCY, async (rawUrl) => {
            if (!slotsLeft()) return;
            let normalizedUrl = rawUrl.trim();
            if (!/^https?:\/\//i.test(normalizedUrl)) {
                normalizedUrl = `https://${normalizedUrl}`;
            }
            if (seen.has(normalizedUrl)) return;
            seen.add(normalizedUrl);

            let domain = normalizedUrl;
            try {
                domain = new URL(normalizedUrl).hostname;
            } catch {
                /* keep raw */
            }

            const baseStore: ShopifyStore = {
                storeName: domain.replace(/^www\./, '').split('.')[0] || domain,
                storeUrl: normalizedUrl,
                scrapedAt: new Date().toISOString(),
            };

            await enrichAndPush(baseStore, 'store_details', null);
        });
    }

    // 2. Process search tasks
    if (slotsLeft() && input.searchTasks.length > 0) {
        await mapWithConcurrency(input.searchTasks, TASK_CONCURRENCY, async (task, index) => {
            if (!slotsLeft()) return;
            const taskQuery = task.keyword || task.niche || 'clothing';
            const taskLabel = task.country ? `${taskQuery} (${task.country})` : taskQuery;
            log.info(`[Task ${index + 1}/${input.searchTasks.length}] Starting: "${taskLabel}"`);

            try {
                const maxForTask = Math.min(task.maxResults, input.maxItems - totalPushed);
                let discovered: ShopifyStore[] = [];

                if (task.keyword || input.enableKeywordSearch) {
                    discovered = await discoverByKeyword([taskQuery], client, {
                        maxResults: maxForTask * 2,
                        country: task.country || undefined,
                        log: (msg) => log.info(msg),
                    });
                } else {
                    discovered = await discoverStores(taskQuery, client, {
                        maxResults: maxForTask * 2,
                        country: task.country || undefined,
                        log: (msg) => log.info(msg),
                    });
                }

                log.info(`[Task ${index + 1}] Found ${discovered.length} matching store(s).`);

                const toProcess: ShopifyStore[] = [];
                for (const store of discovered) {
                    const normUrl = store.storeUrl.toLowerCase().replace(/\/$/, '');
                    if (!seen.has(normUrl)) {
                        seen.add(normUrl);
                        toProcess.push(store);
                    }
                    if (toProcess.length >= maxForTask) break;
                }

                const feature = task.keyword ? 'keyword_search' : 'directory';
                await mapWithConcurrency(toProcess, ENRICH_CONCURRENCY, async (store) => {
                    if (!slotsLeft()) return;
                    await enrichAndPush(store, feature, taskLabel);
                });
            } catch (error) {
                if (error instanceof SpendingLimitReachedError) throw error;
                log.warning(`Search task failed: ${safeFailureMessage(error)}`);
            }
        });
    }

    return { totalPushed, stoppedReason: stopped };
}

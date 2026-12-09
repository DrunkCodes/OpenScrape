import type { HttpClient } from '../utils/httpClient.js';
import { getMarketplace } from '../config/countries.js';
import { collectProducts, type Logger } from './productSources.js';
import { discoverSellers, type DiscoveredSeller } from './sellerDiscovery.js';
import { enrichSellers } from './sellerEnrichment.js';
import type { AmazonCountryCode, ProductHit, ScraperInput, SellerRecord, SourceMode } from '../types.js';

export interface ScraperResult {
    productsDiscovered: number;
    sellersExported: number;
    stats: {
        productsFound: number;
        productsChecked: number;
        productsWithSellers: number;
        sellersDiscovered: number;
        sellersEnriched: number;
    };
}

export interface ScraperEvents {
    /** Stream each enriched seller as soon as it is ready. */
    onSeller?: (record: SellerRecord) => void | Promise<void>;
    /** Return false to stop the pipeline (budget/paywall reached). */
    shouldContinue?: () => boolean;
}

function directProductsFromAsins(
    asins: string[],
    country: AmazonCountryCode,
    source: SourceMode,
    category: string | null,
): ProductHit[] {
    const { domain } = getMarketplace(country);
    return asins.map((asin, index) => ({
        asin,
        title: null,
        price: null,
        rating: null,
        reviewCount: null,
        url: `https://${domain}/dp/${asin}`,
        position: index + 1,
        sourceMode: source,
        category: category ?? undefined,
    }));
}

/**
 * Full pipeline:
 *   1. collect products (keyword search / category best sellers / new releases / trending)
 *   2. discover sellers for those products (offers -> seller ids)
 *   3. enrich sellers (profile contacts + website emails when available),
 *      streaming each finished seller to the caller as soon as it is ready.
 */
export async function runScraper(
    input: ScraperInput,
    client: HttpClient,
    log: Logger,
    events?: ScraperEvents,
): Promise<ScraperResult> {
    const maxSellers = Math.max(1, input.maxSellers);

    // Direct ASINs short-circuit product discovery.
    let products: ProductHit[] = [];
    if (input.asins?.length) {
        log.info(`Products: using ${input.asins.length} direct product identifier(s)`);
        products = directProductsFromAsins(input.asins, input.country, input.source, input.category ?? null);
    } else {
        // Oversample products: not every product introduces a new seller.
        const targetProducts = Math.min(300, Math.ceil(maxSellers * 2.5));
        products = await collectProducts(
            input.source,
            input.keywords ?? [],
            input.category ?? null,
            input.country,
            input.maxPages,
            client,
            log,
            targetProducts,
        );
        log.info(`Products: collected ${products.length} product(s)`);
    }

    if (!products.length) {
        log.warning('No products found for this input — nothing to collect.');
        return {
            productsDiscovered: 0,
            sellersExported: 0,
            stats: {
                productsFound: 0,
                productsChecked: 0,
                productsWithSellers: 0,
                sellersDiscovered: 0,
                sellersEnriched: 0,
            },
        };
    }

    log.info(`Sellers: discovering up to ${maxSellers} unique seller(s) from ${products.length} product(s)`);
    const { sellers, stats } = await discoverSellers(products, client, {
        country: input.country,
        maxSellers,
        maxOffersPerProduct: input.maxOffersPerProduct,
        concurrency: input.concurrency,
        log,
    });
    log.info(`Sellers: discovered ${sellers.size} unique seller(s)`);

    const records = await enrichSellers(sellers, client, {
        country: input.country,
        harvestWebsiteEmails: input.harvestWebsiteEmails,
        websiteEmailMaxPages: input.websiteEmailMaxPages,
        countProducts: input.countProducts ?? true,
        concurrency: input.concurrency,
        log,
        onSeller: events?.onSeller,
        shouldContinue: events?.shouldContinue,
    });

    return {
        productsDiscovered: products.length,
        sellersExported: records.length,
        stats: {
            productsFound: products.length,
            productsChecked: stats.productsChecked,
            productsWithSellers: stats.productsWithSellers,
            sellersDiscovered: sellers.size,
            sellersEnriched: records.length,
        },
    };
}

/** Enrich a fixed list of seller ids directly (no product discovery). */
export async function enrichDirectSellers(
    sellerIds: string[],
    input: ScraperInput,
    client: HttpClient,
    log: Logger,
    events?: ScraperEvents,
): Promise<ScraperResult> {
    const sellers = new Map<string, DiscoveredSeller>();
    for (const sellerId of sellerIds.slice(0, input.maxSellers)) {
        sellers.set(sellerId, { sellerId, offers: [], products: [], foundVia: 'seller-list' });
    }
    log.info(`Sellers: enriching ${sellers.size} seller(s) from the provided list`);

    const records = await enrichSellers(sellers, client, {
        country: input.country,
        harvestWebsiteEmails: input.harvestWebsiteEmails,
        websiteEmailMaxPages: input.websiteEmailMaxPages,
        countProducts: input.countProducts ?? true,
        concurrency: input.concurrency,
        log,
        onSeller: events?.onSeller,
        shouldContinue: events?.shouldContinue,
    });

    return {
        productsDiscovered: 0,
        sellersExported: records.length,
        stats: {
            productsFound: 0,
            productsChecked: 0,
            productsWithSellers: 0,
            sellersDiscovered: sellers.size,
            sellersEnriched: records.length,
        },
    };
}

export { collectProducts };

import { load } from 'cheerio';
import type { HttpClient } from '../utils/httpClient.js';
import { PageNotFoundError } from '../utils/httpClient.js';
import { buildOffersFragmentUrl, parseOffers, extractSellerIdsFromProductPage } from '../parsers/offers.js';
import { processBatches } from '../utils/concurrency.js';
import { getMarketplace } from '../config/countries.js';
import type { AmazonCountryCode, OfferHit, ProductHit, SourceMode } from '../types.js';
import type { Logger } from './productSources.js';

export interface DiscoveredSeller {
    sellerId: string;
    offers: OfferHit[];
    products: ProductHit[];
    foundVia: string;
}

export interface DiscoveryStats {
    productsChecked: number;
    productsWithSellers: number;
    uniqueSellers: number;
}

/**
 * Stage 2: for each product, read the lightweight offers fragment and extract
 * every seller id (featured + other sellers). Falls back to the full product
 * page when the fragment yields nothing. Stops early once `maxSellers`
 * unique sellers were found.
 */
export async function discoverSellers(
    products: ProductHit[],
    client: HttpClient,
    options: {
        country: AmazonCountryCode;
        maxSellers: number;
        maxOffersPerProduct: number;
        concurrency: number;
        log: Logger;
    },
): Promise<{ sellers: Map<string, DiscoveredSeller>; stats: DiscoveryStats }> {
    const sellers = new Map<string, DiscoveredSeller>();
    const stats: DiscoveryStats = { productsChecked: 0, productsWithSellers: 0, uniqueSellers: 0 };
    // The offers fragment is cheap when available, but unavailable on some
    // marketplaces/layouts — disable it globally after the first miss.
    let fragmentDisabled = false;
    const marketplaceId = getMarketplace(options.country).marketplaceId;

    const productQueue = [...products];

    await processBatches(
        productQueue,
        options.concurrency,
        async (product) => {
            if (sellers.size >= options.maxSellers) return null;
            stats.productsChecked += 1;

            const sessionId = `p${Math.random().toString(36).slice(2, 10)}`;
            let offers: OfferHit[] = [];

            // 1) Cheap path: lightweight offers fragment (all sellers).
            if (!fragmentDisabled) {
                try {
                    const html = await client.fetchHtml(buildOffersFragmentUrl(product.asin, options.country), {
                        country: options.country,
                        sessionId,
                        maxRetries: 2,
                    });
                    offers = parseOffers(html, load(html), product.asin);
                } catch (error) {
                    if (error instanceof PageNotFoundError) fragmentDisabled = true;
                }
            }

            // 2) Fallback: seller ids hidden in the full product page.
            if (!offers.length) {
                try {
                    const html = await client.fetchHtml(product.url, { country: options.country, sessionId });
                    offers = extractSellerIdsFromProductPage(html, product.asin);
                } catch {
                    /* product page unavailable — skip */
                }
            }

            // Filter out marketplace-retail pseudo-sellers.
            offers = offers.filter((offer) => offer.sellerId !== marketplaceId);

            if (!offers.length) return null;
            stats.productsWithSellers += 1;

            let addedNew = false;
            for (const offer of offers.slice(0, Math.max(1, options.maxOffersPerProduct))) {
                const existing = sellers.get(offer.sellerId);
                if (existing) {
                    if (existing.products.length < 3) existing.products.push(product);
                } else {
                    if (sellers.size >= options.maxSellers) break;
                    sellers.set(offer.sellerId, {
                        sellerId: offer.sellerId,
                        offers: [offer],
                        products: [product],
                        foundVia: describeSource(product),
                    });
                    addedNew = true;
                }
            }
            if (addedNew) stats.uniqueSellers = sellers.size;

            if (sellers.size >= options.maxSellers) {
                options.log.info(
                    `Sellers: reached target of ${options.maxSellers} unique seller(s) after ${stats.productsChecked} product(s)`,
                );
            } else {
                options.log.info(
                    `Sellers: ${product.asin} added offers — unique ${sellers.size}/${options.maxSellers}`,
                );
            }
            return true;
        },
        () => sellers.size >= options.maxSellers,
    );

    return { sellers, stats };
}

function describeSource(product: ProductHit & { keyword?: string; category?: string }): string {
    switch (product.sourceMode) {
        case 'keyword':
            return `keyword:"${product.keyword ?? ''}"`;
        case 'bestsellers':
        case 'new-releases':
        case 'movers-shakers':
            return `${product.sourceMode}:${product.category ?? ''}`;
        case 'category-url':
            return `url:${product.category ?? ''}`;
        default:
            return product.sourceMode as SourceMode;
    }
}

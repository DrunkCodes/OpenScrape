import type { ActorInput, RunContext } from '../types.js';
import type { EbayHttpClient } from '../utils/httpClient.js';
import { sellerProfileUrl } from '../config/countries.js';
import {
    buildSellerProductsUrlAlternates,
    hasNextSellerProductsPage,
    parseSellerProductsPage,
    parseSellerProfilePage,
    SELLER_PROFILE_WAIT_SELECTOR,
    withSellerProductsMeta,
    withSellerProfileMeta,
} from '../parsers/sellerProfile.js';
import { SEARCH_WAIT_SELECTOR } from '../utils/html.js';

export async function runSellerProfile(
    input: ActorInput,
    client: EbayHttpClient,
    ctx: RunContext,
): Promise<void> {
    const sellers = input.sellerUsernames ?? [];
    if (!sellers.length) {
        ctx.log.warning('Seller Profile enabled but no usernames — skipping');
        return;
    }

    const country = input.sellerProfileCountry ?? 'US';
    const includeProducts = input.includeSellerProducts !== false;
    const maxProducts = Math.min(Math.max(input.sellerProductsMaxResults ?? 20, 1), 100);
    const maxPages = 5;

    let totalPushed = 0;

    for (const seller of sellers) {
        const profileUrl = sellerProfileUrl(seller, country);
        ctx.log.info(`Seller Profile: ${seller} on ${country}`);

        const { html, $ } = await client.fetchCheerio(profileUrl, {
            country,
            waitSelector: SELLER_PROFILE_WAIT_SELECTOR,
            maxRetries: 8,
        });

        const profileRecord = withSellerProfileMeta(parseSellerProfilePage(html, $, seller, country));
        const profileOk = await ctx.pushData(profileRecord);
        if (!profileOk) {
            ctx.log.info(`Seller Profile total: ${totalPushed} record(s) (spending limit reached)`);
            return;
        }
        totalPushed += 1;

        if (!includeProducts) {
            ctx.log.info(`Seller Profile ${seller}: pushed profile only`);
            continue;
        }

        ctx.log.info(`Seller Products: ${seller}, target ${maxProducts} listings`);

        const collected: ReturnType<typeof parseSellerProductsPage> = [];
        let page = 1;

        while (collected.length < maxProducts && page <= maxPages) {
            const listingsUrls = buildSellerProductsUrlAlternates(seller, country, page);
            let pageProducts: ReturnType<typeof parseSellerProductsPage> = [];
            let listingsHtml = '';

            for (const listingsUrl of listingsUrls) {
                ctx.log.info(`Fetching seller listings page ${page}: ${listingsUrl}`);
                try {
                    const listingsFetch = await client.fetchCheerio(listingsUrl, {
                        country,
                        waitSelector: SEARCH_WAIT_SELECTOR,
                        maxRetries: 8,
                        warmSteps: [profileUrl],
                        referer: profileUrl,
                    });
                    listingsHtml = listingsFetch.html;
                    pageProducts = parseSellerProductsPage(
                        listingsFetch.html,
                        listingsFetch.$,
                        seller,
                        country,
                        collected.length,
                    );
                    if (pageProducts.length) break;
                    ctx.log.warning(`No seller products parsed from ${listingsUrl}`);
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    ctx.log.warning(`Seller listings fetch failed (${listingsUrl}): ${message}`);
                }
            }

            if (!pageProducts.length) break;

            collected.push(...pageProducts);
            if (!hasNextSellerProductsPage(listingsHtml, page) || collected.length >= maxProducts) break;
            page += 1;
        }

        for (const product of withSellerProductsMeta(collected.slice(0, maxProducts))) {
            const canContinue = await ctx.pushData(product);
            if (!canContinue) {
                ctx.log.info(`Seller Profile total: ${totalPushed} record(s) (spending limit reached)`);
                return;
            }
            totalPushed += 1;
        }

        ctx.log.info(
            `Seller Profile ${seller}: pushed profile + ${Math.min(collected.length, maxProducts)} product(s)`,
        );
    }

    ctx.log.info(`Seller Profile total: ${totalPushed} record(s)`);
}

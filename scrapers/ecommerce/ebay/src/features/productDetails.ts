import type { ActorInput, RunContext } from '../types.js';
import type { EbayHttpClient } from '../utils/httpClient.js';
import { itemIdsFromInput } from '../normalizeInput.js';
import { parseProductDetailsPage } from '../parsers/productDetails.js';
import { detectCountryFromUrl, productUrl } from '../config/countries.js';
import { extractItemIdFromUrl } from '../utils/parsing.js';
import { DETAILS_WAIT_SELECTOR } from '../utils/html.js';

export async function runProductDetails(
    input: ActorInput,
    client: EbayHttpClient,
    ctx: RunContext,
): Promise<void> {
    const country = input.detailsCountry ?? 'US';
    const itemIds = itemIdsFromInput(input);

    if (!itemIds.length) {
        ctx.log.warning('Product Details enabled but no valid item IDs — skipping');
        return;
    }

    ctx.log.info(`Product Details: ${itemIds.length} item(s) on ${country}`);

    for (const itemId of itemIds) {
        const urlFromList = input.productUrls?.find((u) => extractItemIdFromUrl(u) === itemId);
        const url = urlFromList ?? productUrl(itemId, country);
        const fetchCountry = urlFromList ? (detectCountryFromUrl(urlFromList) ?? country) : country;

        ctx.log.info(`Fetching details for item ${itemId}`);

        const { html, $ } = await client.fetchCheerio(url, {
            country: fetchCountry,
            waitSelector: DETAILS_WAIT_SELECTOR,
        });

        const record = parseProductDetailsPage(html, $, itemId, fetchCountry);
        const canContinue = await ctx.pushData(record);
        if (!canContinue) {
            ctx.log.info('Product Details: spending limit reached — stopping');
            return;
        }
    }

    ctx.log.info(`Product Details: pushed ${itemIds.length} record(s)`);
}

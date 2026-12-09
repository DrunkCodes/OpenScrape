import type { ActorInput, RunContext } from '../types.js';
import type { AmazonHttpClient } from '../utils/httpClient.js';
import { asinsFromInput } from '../normalizeInput.js';
import { parseProductDetailsPage } from '../parsers/productDetails.js';
import { detectCountryFromUrl, productUrl } from '../config/countries.js';
import { extractAsinFromUrl } from '../utils/parsing.js';

export async function runProductDetails(
    input: ActorInput,
    client: AmazonHttpClient,
    ctx: RunContext,
): Promise<void> {
    const country = input.detailsCountry ?? 'US';
    const asins = asinsFromInput(input);

    if (!asins.length) {
        ctx.log.warning('Product Details enabled but no valid ASINs — skipping');
        return;
    }

    ctx.log.info(`Product Details: ${asins.length} ASIN(s) on ${country}`);

    for (const asin of asins) {
        const urlFromList = input.productUrls?.find((u) => extractAsinFromUrl(u)?.toUpperCase() === asin);
        const url = urlFromList ?? productUrl(asin, country);
        const fetchCountry = urlFromList ? (detectCountryFromUrl(urlFromList) ?? country) : country;

        ctx.log.info(`Fetching details for ${asin}`);

        const { html, $ } = await client.fetchCheerio(url, {
            country: fetchCountry,
            waitSelector: '#productTitle, #title',
        });

        const record = parseProductDetailsPage(html, $, asin, fetchCountry);
        await ctx.pushData(record);
    }

    ctx.log.info(`Product Details: pushed ${asins.length} record(s)`);
}

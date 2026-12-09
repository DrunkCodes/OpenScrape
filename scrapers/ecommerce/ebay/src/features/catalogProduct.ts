import type { ActorInput, RunContext } from '../types.js';
import { resolveCountry } from '../config/countries.js';
import type { EbayHttpClient } from '../utils/httpClient.js';
import {
    CATALOG_WAIT_SELECTOR,
    catalogProductUrl,
    parseCatalogProductPage,
    resolveCatalogFetchCountry,
    resolveCatalogTargets,
} from '../parsers/catalogProduct.js';

export async function runCatalogProduct(
    input: ActorInput,
    client: EbayHttpClient,
    ctx: RunContext,
): Promise<void> {
    const targets = resolveCatalogTargets(input.catalogEpids, input.catalogUrls);
    if (!targets.length) {
        ctx.log.warning('Catalog Product enabled but no catalog EPIDs/URLs — skipping');
        return;
    }

    const country = input.catalogCountry ?? resolveCountry(input.country ?? 'US');
    ctx.log.info(`Catalog Product: ${targets.length} product(s) on ${country}`);

    for (const target of targets) {
        const fetchCountry = resolveCatalogFetchCountry(target, country);
        const url = target.url ?? catalogProductUrl(target.epid, fetchCountry);

        ctx.log.info(`Fetching catalog product ${target.epid}: ${url}`);

        const { html, $ } = await client.fetchCheerio(url, {
            country: fetchCountry,
            waitSelector: CATALOG_WAIT_SELECTOR,
            maxRetries: 7,
        });

        const record = parseCatalogProductPage(html, $, target.epid, fetchCountry, url);
        const canContinue = await ctx.pushData(record);
        if (!canContinue) {
            ctx.log.info('Catalog Product: spending limit reached — stopping');
            return;
        }
    }

    ctx.log.info(`Catalog Product: pushed ${targets.length} record(s)`);
}

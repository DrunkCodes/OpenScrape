import type { ActorInput, RunContext } from '../types.js';
import type { AmazonHttpClient } from '../utils/httpClient.js';
import { parseAsinList } from '../utils/parsing.js';
import {
    buildOffersUrl,
    hasMoreOffersPages,
    parseOfferConditions,
    parseOffersPage,
} from '../parsers/productOffers.js';

const MAX_OFFERS_ASINS = 10;
const OFFERS_PAGE_SIZE = 10;

export async function runProductOffers(
    input: ActorInput,
    client: AmazonHttpClient,
    ctx: RunContext,
): Promise<void> {
    const asins = parseAsinList(input.offersAsins);
    if (!asins.length) {
        ctx.log.warning('Product Offers enabled but no valid ASINs — skipping');
        return;
    }

    if (asins.length > MAX_OFFERS_ASINS) {
        throw new Error(`Product Offers supports at most ${MAX_OFFERS_ASINS} ASINs (got ${asins.length})`);
    }

    const country = input.offersCountry ?? 'US';
    const conditions = parseOfferConditions(input.offersProductCondition);
    ctx.log.info(`Product Offers: ${asins.length} ASIN(s) on ${country}`);

    let total = 0;
    for (const asin of asins) {
        let startIndex = 0;
        const allOffers: ReturnType<typeof parseOffersPage> = [];
        const seenSellers = new Set<string>();

        while (true) {
            const url = buildOffersUrl(asin, country, conditions, startIndex);
            ctx.log.info(`Fetching offers for ${asin} (startIndex=${startIndex})`);

            const { html, $ } = await client.fetchCheerio(url, {
                country,
                waitSelector: '#aod-offer-list, #aod-offer, #buybox, .olpOffer',
            });

            const offers = parseOffersPage(html, $, asin, country, startIndex);
            let newCount = 0;
            for (const offer of offers) {
                const key = `${offer.seller ?? ''}:${offer.price ?? 0}:${offer.condition ?? ''}`;
                if (seenSellers.has(key)) continue;
                seenSellers.add(key);
                allOffers.push(offer);
                newCount += 1;
            }

            if (!newCount || !hasMoreOffersPages(html, startIndex) || offers.length < OFFERS_PAGE_SIZE) break;
            startIndex += OFFERS_PAGE_SIZE;
        }

        for (const offer of allOffers) {
            await ctx.pushData(offer);
            total += 1;
        }

        ctx.log.info(`Product Offers ${asin}: pushed ${allOffers.length} offer record(s)`);
    }

    ctx.log.info(`Product Offers total: ${total} offer record(s)`);
}

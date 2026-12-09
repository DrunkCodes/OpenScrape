import type { CheerioAPI } from 'cheerio';
import { buildMarketplaceUrl } from '../config/countries.js';
import type { AmazonCountryCode, OfferHit } from '../types.js';
import { parsePrice } from '../utils/parsing.js';

/**
 * Lightweight offers fragment listing every seller for a product
 * (price, condition, seller link) — much lighter than the full product page.
 */
export function buildOffersFragmentUrl(asin: string, country: AmazonCountryCode, page = 1): string {
    const params = new URLSearchParams({
        asin: asin.toUpperCase(),
        pc: 'dp',
        experienceId: 'aodAjaxMain',
    });
    if (page > 1) params.set('pageno', String(page));
    return buildMarketplaceUrl(`/gp/product/ajax/ref=aod_f_new?${params.toString()}`, country);
}

const SELLER_ID_PATTERN = /seller=([A-Z0-9]{8,20})/i;

export function parseOffers(html: string, $: CheerioAPI, asin: string): OfferHit[] {
    const offers: OfferHit[] = [];
    const seen = new Set<string>();

    const offerNodes = $('#aod-offer, div[id^="aod-offer"]');
    offerNodes.each((_index, el) => {
        const node = $(el);
        const href =
            node.find('a[href*="/sp?seller="]').first().attr('href') ??
            node.find('a[href*="seller="]').first().attr('href') ??
            node.html() ??
            '';
        const sellerId = href.match(SELLER_ID_PATTERN)?.[1]?.toUpperCase();
        if (!sellerId || seen.has(sellerId)) return;
        seen.add(sellerId);

        const price = parsePrice(node.find('span.a-offscreen').first().text());
        const condition =
            node.find('#aod-offer-heading, .aod-detail-of-offer .a-size-base').first().text().trim() ||
            node.find('[data-aod-option-type="condition"]').first().text().trim() ||
            null;

        offers.push({
            sellerId,
            asin,
            price,
            condition: condition ? condition.replace(/\s+/g, ' ').slice(0, 120) : null,
            // The first offer in the list is the featured/buy-box offer.
            isBuyBox: offers.length === 0,
        });
    });

    // Fallback: raw scan for seller ids in the fragment.
    if (!offers.length) {
        for (const match of html.matchAll(SELLER_ID_PATTERN)) {
            const sellerId = match[1].toUpperCase();
            if (seen.has(sellerId)) continue;
            seen.add(sellerId);
            offers.push({ sellerId, asin, price: null, condition: null, isBuyBox: false });
        }
    }

    return offers;
}

/** Amazon retail ("sold by marketplace") pseudo-seller IDs per country — not real sellers. */
const MARKETPLACE_RETAIL_SELLER_IDS = new Set([
    'ATVPDKIKX0DER', // US
    'A3P5ROKL5A1OLE', // UK
    'A1PA6795UKMFR9', // DE
    'A13V1IB3VIYZZH', // FR
    'APJ6JRA9NG5V4', // IT
    'A1RKKUPIHCS9HS', // ES
    'A21TJRUUN4KGV', // IN
    'A39IBJ37TRP1C6', // AU
    'A1VC38T7YXB528', // JP
    'A3JWKAKR8XB7XF', // legacy
    'A2Q3Y263D00KWC', // BR
    'A1AM78C64UM0Y8', // MX
    'A17E79C6D8DWNP', // SA
    'A2VIGQ35RCS4UG', // AE
]);

/** Extract third-party seller ids from a full product page (fallback path). */
export function extractSellerIdsFromProductPage(html: string, asin: string): OfferHit[] {
    const sellerIds = new Set<string>();

    // Hidden merchant inputs.
    for (const match of html.matchAll(/id=["']merchantID["'][^>]*value=["']([A-Z0-9]{8,20})["']/gi)) {
        sellerIds.add(match[1].toUpperCase());
    }
    // attribute order may differ: value first
    for (const match of html.matchAll(/value=["']([A-Z0-9]{8,20})["'][^>]*name=["']merchantID["']/gi)) {
        sellerIds.add(match[1].toUpperCase());
    }
    // Direct seller links & encoded twister data.
    for (const match of html.matchAll(/seller(?:ProfileTriggerId)?(?:=|%3D)([A-Z0-9]{8,20})/gi)) {
        sellerIds.add(match[1].toUpperCase());
    }
    for (const match of html.matchAll(/"sellerId"\s*:\s*"([A-Z0-9]{8,20})"/g)) {
        sellerIds.add(match[1].toUpperCase());
    }

    return [...sellerIds]
        .filter((id) => !MARKETPLACE_RETAIL_SELLER_IDS.has(id))
        .map((sellerId) => ({ sellerId, asin, price: null, condition: null, isBuyBox: false }));
}

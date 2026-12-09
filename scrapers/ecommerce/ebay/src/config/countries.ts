import type { EbayCountryCode } from '../types.js';

export interface EbayMarketplace {
    country: EbayCountryCode;
    domain: string;
    language: string;
    currency: string;
    locale: string;
}

const MARKETPLACES: Record<EbayCountryCode, EbayMarketplace> = {
    US: { country: 'US', domain: 'www.ebay.com', language: 'en-US', currency: 'USD', locale: 'en-US' },
    UK: { country: 'UK', domain: 'www.ebay.co.uk', language: 'en-GB', currency: 'GBP', locale: 'en-GB' },
    DE: { country: 'DE', domain: 'www.ebay.de', language: 'de-DE', currency: 'EUR', locale: 'de-DE' },
    FR: { country: 'FR', domain: 'www.ebay.fr', language: 'fr-FR', currency: 'EUR', locale: 'fr-FR' },
    IT: { country: 'IT', domain: 'www.ebay.it', language: 'it-IT', currency: 'EUR', locale: 'it-IT' },
    ES: { country: 'ES', domain: 'www.ebay.es', language: 'es-ES', currency: 'EUR', locale: 'es-ES' },
    AU: { country: 'AU', domain: 'www.ebay.com.au', language: 'en-AU', currency: 'AUD', locale: 'en-AU' },
    CA: { country: 'CA', domain: 'www.ebay.ca', language: 'en-CA', currency: 'CAD', locale: 'en-CA' },
    AT: { country: 'AT', domain: 'www.ebay.at', language: 'de-AT', currency: 'EUR', locale: 'de-AT' },
    CH: { country: 'CH', domain: 'www.ebay.ch', language: 'de-CH', currency: 'CHF', locale: 'de-CH' },
    IE: { country: 'IE', domain: 'www.ebay.ie', language: 'en-IE', currency: 'EUR', locale: 'en-IE' },
    NL: { country: 'NL', domain: 'www.ebay.nl', language: 'nl-NL', currency: 'EUR', locale: 'nl-NL' },
    BE: { country: 'BE', domain: 'www.ebay.be', language: 'nl-BE', currency: 'EUR', locale: 'nl-BE' },
    PL: { country: 'PL', domain: 'www.ebay.pl', language: 'pl-PL', currency: 'PLN', locale: 'pl-PL' },
    SG: { country: 'SG', domain: 'www.ebay.com.sg', language: 'en-SG', currency: 'SGD', locale: 'en-SG' },
    MY: { country: 'MY', domain: 'www.ebay.com.my', language: 'en-MY', currency: 'MYR', locale: 'en-MY' },
    PH: { country: 'PH', domain: 'www.ebay.ph', language: 'en-PH', currency: 'PHP', locale: 'en-PH' },
    HK: { country: 'HK', domain: 'www.ebay.com.hk', language: 'zh-HK', currency: 'HKD', locale: 'zh-HK' },
    MX: { country: 'MX', domain: 'www.ebay.com.mx', language: 'es-MX', currency: 'MXN', locale: 'es-MX' },
    BR: { country: 'BR', domain: 'www.ebay.com.br', language: 'pt-BR', currency: 'BRL', locale: 'pt-BR' },
};

const COUNTRY_ALIASES: Record<string, EbayCountryCode> = {
    GB: 'UK',
    USA: 'US',
};

export function resolveCountry(country: string): EbayCountryCode {
    const upper = country.toUpperCase();
    const aliased = COUNTRY_ALIASES[upper] ?? upper;
    if (aliased in MARKETPLACES) return aliased as EbayCountryCode;
    return 'US';
}

export function getMarketplace(country: EbayCountryCode = 'US'): EbayMarketplace {
    return MARKETPLACES[country] ?? MARKETPLACES.US;
}

export function buildEbayUrl(path: string, country: EbayCountryCode = 'US'): string {
    const { domain } = getMarketplace(country);
    const normalized = path.startsWith('/') ? path : `/${path}`;
    return `https://${domain}${normalized}`;
}

export function productUrl(itemId: string, country: EbayCountryCode = 'US'): string {
    return buildEbayUrl(`/itm/${itemId}`, country);
}

export function homepageUrl(country: EbayCountryCode = 'US'): string {
    return `https://${getMarketplace(country).domain}/`;
}

export function sellerFeedbackUrl(username: string, country: EbayCountryCode = 'US'): string {
    return buildEbayUrl(`/fdbk/feedback_profile/${encodeURIComponent(username)}`, country);
}

export function sellerProfileUrl(username: string, country: EbayCountryCode = 'US'): string {
    return buildEbayUrl(`/usr/${encodeURIComponent(username)}`, country);
}

export function sellerListingsUrl(username: string, country: EbayCountryCode = 'US', page = 1): string {
    const params = new URLSearchParams();
    params.set('_ssn', username);
    if (page > 1) params.set('_pgn', String(page));
    return buildEbayUrl(`/sch/i.html?${params.toString()}`, country);
}

export function catalogProductUrl(epid: string, country: EbayCountryCode = 'US'): string {
    return buildEbayUrl(`/p/${epid}`, country);
}

export function categoryUrl(categoryId: string, country: EbayCountryCode = 'US'): string {
    return buildEbayUrl(`/b/${categoryId}`, country);
}

export function dealsUrl(country: EbayCountryCode = 'US'): string {
    return buildEbayUrl('/deals', country);
}

export function detectCountryFromUrl(url: string): EbayCountryCode | null {
    try {
        const hostname = new URL(url).hostname.toLowerCase();
        for (const marketplace of Object.values(MARKETPLACES)) {
            if (hostname === marketplace.domain || hostname.endsWith(`.${marketplace.domain.replace(/^www\./, '')}`)) {
                return marketplace.country;
            }
        }
    } catch {
        return null;
    }
    return null;
}

export const ALL_COUNTRY_CODES = Object.keys(MARKETPLACES) as EbayCountryCode[];

export function listMarketplaces(): EbayMarketplace[] {
    return Object.values(MARKETPLACES);
}

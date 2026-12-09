import type { AmazonCountryCode } from '../types.js';

export interface AmazonMarketplace {
    country: AmazonCountryCode;
    domain: string;
    marketplaceId: string;
    language: string;
    currency: string;
    locale: string;
}

const MARKETPLACES: Record<AmazonCountryCode, AmazonMarketplace> = {
    US: {
        country: 'US',
        domain: 'www.amazon.com',
        marketplaceId: 'ATVPDKIKX0DER',
        language: 'en_US',
        currency: 'USD',
        locale: 'en-US',
    },
    AU: {
        country: 'AU',
        domain: 'www.amazon.com.au',
        marketplaceId: 'A39IBJ37TRP1C6',
        language: 'en_AU',
        currency: 'AUD',
        locale: 'en-AU',
    },
    BR: {
        country: 'BR',
        domain: 'www.amazon.com.br',
        marketplaceId: 'A2Q3Y263D00KWC',
        language: 'pt_BR',
        currency: 'BRL',
        locale: 'pt-BR',
    },
    CA: {
        country: 'CA',
        domain: 'www.amazon.ca',
        marketplaceId: 'A2EUQ1WTGCTBG2',
        language: 'en_CA',
        currency: 'CAD',
        locale: 'en-CA',
    },
    CN: {
        country: 'CN',
        domain: 'www.amazon.cn',
        marketplaceId: 'AAHKV2X7AFYLW',
        language: 'zh_CN',
        currency: 'CNY',
        locale: 'zh-CN',
    },
    FR: {
        country: 'FR',
        domain: 'www.amazon.fr',
        marketplaceId: 'A13V1IB3VIYZZH',
        language: 'fr_FR',
        currency: 'EUR',
        locale: 'fr-FR',
    },
    DE: {
        country: 'DE',
        domain: 'www.amazon.de',
        marketplaceId: 'A1PA6795UKMFR9',
        language: 'de_DE',
        currency: 'EUR',
        locale: 'de-DE',
    },
    IN: {
        country: 'IN',
        domain: 'www.amazon.in',
        marketplaceId: 'A21TJRUUN4KGV',
        language: 'en_IN',
        currency: 'INR',
        locale: 'en-IN',
    },
    IT: {
        country: 'IT',
        domain: 'www.amazon.it',
        marketplaceId: 'APJ6JRA9NG5V4',
        language: 'it_IT',
        currency: 'EUR',
        locale: 'it-IT',
    },
    MX: {
        country: 'MX',
        domain: 'www.amazon.com.mx',
        marketplaceId: 'A1AM78C64UM0Y8',
        language: 'es_MX',
        currency: 'MXN',
        locale: 'es-MX',
    },
    NL: {
        country: 'NL',
        domain: 'www.amazon.nl',
        marketplaceId: 'A1805IZSGTT6HS',
        language: 'nl_NL',
        currency: 'EUR',
        locale: 'nl-NL',
    },
    SG: {
        country: 'SG',
        domain: 'www.amazon.sg',
        marketplaceId: 'A19VAU5U5O7RUS',
        language: 'en_SG',
        currency: 'SGD',
        locale: 'en-SG',
    },
    ES: {
        country: 'ES',
        domain: 'www.amazon.es',
        marketplaceId: 'A1RKKUPIHCS9HS',
        language: 'es_ES',
        currency: 'EUR',
        locale: 'es-ES',
    },
    TR: {
        country: 'TR',
        domain: 'www.amazon.com.tr',
        marketplaceId: 'A33AVAJ2PDY3EV',
        language: 'tr_TR',
        currency: 'TRY',
        locale: 'tr-TR',
    },
    AE: {
        country: 'AE',
        domain: 'www.amazon.ae',
        marketplaceId: 'A2VIGQ35RCS4UG',
        language: 'en_AE',
        currency: 'AED',
        locale: 'en-AE',
    },
    GB: {
        country: 'GB',
        domain: 'www.amazon.co.uk',
        marketplaceId: 'A1F83G8C2ARO7P',
        language: 'en_GB',
        currency: 'GBP',
        locale: 'en-GB',
    },
    JP: {
        country: 'JP',
        domain: 'www.amazon.co.jp',
        marketplaceId: 'A1VC38T7YXB528',
        language: 'ja_JP',
        currency: 'JPY',
        locale: 'ja-JP',
    },
    SA: {
        country: 'SA',
        domain: 'www.amazon.sa',
        marketplaceId: 'A17E79C6D8DWNP',
        language: 'en_AE',
        currency: 'SAR',
        locale: 'en-SA',
    },
    PL: {
        country: 'PL',
        domain: 'www.amazon.pl',
        marketplaceId: 'A1C3SOZRARQ6R3',
        language: 'pl_PL',
        currency: 'PLN',
        locale: 'pl-PL',
    },
    SE: {
        country: 'SE',
        domain: 'www.amazon.se',
        marketplaceId: 'A2NODRKZP88ZB9',
        language: 'sv_SE',
        currency: 'SEK',
        locale: 'sv-SE',
    },
    BE: {
        country: 'BE',
        domain: 'www.amazon.com.be',
        marketplaceId: 'AMEN7PMS3EDWL',
        language: 'nl_BE',
        currency: 'EUR',
        locale: 'nl-BE',
    },
    EG: {
        country: 'EG',
        domain: 'www.amazon.eg',
        marketplaceId: 'ARBP9OOSHTCHU',
        language: 'en_AE',
        currency: 'EGP',
        locale: 'en-EG',
    },
    ZA: {
        country: 'ZA',
        domain: 'www.amazon.co.za',
        marketplaceId: 'AE08WJ6YKNBMC',
        language: 'en_ZA',
        currency: 'ZAR',
        locale: 'en-ZA',
    },
    IE: {
        country: 'IE',
        domain: 'www.amazon.ie',
        marketplaceId: 'A28R8C7NBKEWEA',
        language: 'en_IE',
        currency: 'EUR',
        locale: 'en-IE',
    },
};

export function getMarketplace(country: AmazonCountryCode = 'US'): AmazonMarketplace {
    return MARKETPLACES[country] ?? MARKETPLACES.US;
}

export function buildAmazonUrl(path: string, country: AmazonCountryCode = 'US'): string {
    const { domain } = getMarketplace(country);
    const normalized = path.startsWith('/') ? path : `/${path}`;
    return `https://${domain}${normalized}`;
}

export function productUrl(asin: string, country: AmazonCountryCode = 'US'): string {
    return buildAmazonUrl(`/dp/${asin.toUpperCase()}`, country);
}

export function offersUrl(asin: string, country: AmazonCountryCode = 'US'): string {
    return buildAmazonUrl(`/gp/offer-listing/${asin.toUpperCase()}`, country);
}

export function reviewsUrl(asin: string, country: AmazonCountryCode = 'US'): string {
    return buildAmazonUrl(`/product-reviews/${asin.toUpperCase()}`, country);
}

export function detectCountryFromUrl(url: string): AmazonCountryCode | null {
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

export const ALL_COUNTRY_CODES = Object.keys(MARKETPLACES) as AmazonCountryCode[];

import type { AmazonCountryCode } from '../types.js';

export interface AmazonMarketplace {
    country: AmazonCountryCode;
    domain: string;
    marketplaceId: string;
    locale: string;
    currency: string;
}

const MARKETPLACES: Record<AmazonCountryCode, AmazonMarketplace> = {
    US: { country: 'US', domain: 'www.amazon.com', marketplaceId: 'ATVPDKIKX0DER', locale: 'en-US', currency: 'USD' },
    CA: { country: 'CA', domain: 'www.amazon.ca', marketplaceId: 'A2EUQ1WTGCTBG2', locale: 'en-CA', currency: 'CAD' },
    GB: { country: 'GB', domain: 'www.amazon.co.uk', marketplaceId: 'A1F83G8C2ARO7P', locale: 'en-GB', currency: 'GBP' },
    DE: { country: 'DE', domain: 'www.amazon.de', marketplaceId: 'A1PA6795UKMFR9', locale: 'de-DE', currency: 'EUR' },
    FR: { country: 'FR', domain: 'www.amazon.fr', marketplaceId: 'A13V1IB3VIYZZH', locale: 'fr-FR', currency: 'EUR' },
    IT: { country: 'IT', domain: 'www.amazon.it', marketplaceId: 'APJ6JRA9NG5V4', locale: 'it-IT', currency: 'EUR' },
    ES: { country: 'ES', domain: 'www.amazon.es', marketplaceId: 'A1RKKUPIHCS9HS', locale: 'es-ES', currency: 'EUR' },
    AU: { country: 'AU', domain: 'www.amazon.com.au', marketplaceId: 'A39IBJ37TRP1C6', locale: 'en-AU', currency: 'AUD' },
    IN: { country: 'IN', domain: 'www.amazon.in', marketplaceId: 'A21TJRUUN4KGV', locale: 'en-IN', currency: 'INR' },
    JP: { country: 'JP', domain: 'www.amazon.co.jp', marketplaceId: 'A1VC38T7YXB528', locale: 'ja-JP', currency: 'JPY' },
    MX: { country: 'MX', domain: 'www.amazon.com.mx', marketplaceId: 'A1AM78C64UM0Y8', locale: 'es-MX', currency: 'MXN' },
    AE: { country: 'AE', domain: 'www.amazon.ae', marketplaceId: 'A2VIGQ35RCS4UG', locale: 'en-AE', currency: 'AED' },
    NL: { country: 'NL', domain: 'www.amazon.nl', marketplaceId: 'A1805IZSGTT6HS', locale: 'nl-NL', currency: 'EUR' },
    SE: { country: 'SE', domain: 'www.amazon.se', marketplaceId: 'A2NODRKZP88ZB9', locale: 'sv-SE', currency: 'SEK' },
    PL: { country: 'PL', domain: 'www.amazon.pl', marketplaceId: 'A1C3SOZRARQ6R3', locale: 'pl-PL', currency: 'PLN' },
    BE: { country: 'BE', domain: 'www.amazon.com.be', marketplaceId: 'AMEN7PMS3EDWL', locale: 'nl-BE', currency: 'EUR' },
    SG: { country: 'SG', domain: 'www.amazon.sg', marketplaceId: 'A19VAU5U5O7RUS', locale: 'en-SG', currency: 'SGD' },
    BR: { country: 'BR', domain: 'www.amazon.com.br', marketplaceId: 'A2Q3Y263D00KWC', locale: 'pt-BR', currency: 'BRL' },
    TR: { country: 'TR', domain: 'www.amazon.com.tr', marketplaceId: 'A33AVAJ2PDY3EV', locale: 'tr-TR', currency: 'TRY' },
    SA: { country: 'SA', domain: 'www.amazon.sa', marketplaceId: 'A17E79C6D8DWNP', locale: 'en-AE', currency: 'SAR' },
    EG: { country: 'EG', domain: 'www.amazon.eg', marketplaceId: 'ARBP9OOSHTCHU', locale: 'en-AE', currency: 'EGP' },
    ZA: { country: 'ZA', domain: 'www.amazon.co.za', marketplaceId: 'AE08WJ6YKNBMC', locale: 'en-ZA', currency: 'ZAR' },
    IE: { country: 'IE', domain: 'www.amazon.ie', marketplaceId: 'A28R8C7NBKEWEA', locale: 'en-IE', currency: 'EUR' },
    CN: { country: 'CN', domain: 'www.amazon.cn', marketplaceId: 'AAHKV2X7AFYLW', locale: 'zh-CN', currency: 'CNY' },
};

export function getMarketplace(country: AmazonCountryCode = 'US'): AmazonMarketplace {
    return MARKETPLACES[country] ?? MARKETPLACES.US;
}

export function buildMarketplaceUrl(path: string, country: AmazonCountryCode = 'US'): string {
    const { domain } = getMarketplace(country);
    const normalized = path.startsWith('/') ? path : `/${path}`;
    return `https://${domain}${normalized}`;
}

export const ALL_COUNTRY_CODES = Object.keys(MARKETPLACES) as AmazonCountryCode[];

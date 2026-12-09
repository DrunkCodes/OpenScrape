export type WalmartCountryCode = 'US' | 'CA';

export interface WalmartMarketplace {
    country: WalmartCountryCode;
    domain: string;
    language: string;
    currency: string;
    locale: string;
}

const MARKETPLACES: Record<WalmartCountryCode, WalmartMarketplace> = {
    US: {
        country: 'US',
        domain: 'www.walmart.com',
        language: 'en_US',
        currency: 'USD',
        locale: 'en-US',
    },
    CA: {
        country: 'CA',
        domain: 'www.walmart.ca',
        language: 'en_CA',
        currency: 'CAD',
        locale: 'en-CA',
    },
};

export function getMarketplace(country: WalmartCountryCode = 'US'): WalmartMarketplace {
    return MARKETPLACES[country] ?? MARKETPLACES.US;
}

export function buildWalmartUrl(path: string, country: WalmartCountryCode = 'US'): string {
    const { domain } = getMarketplace(country);
    const normalized = path.startsWith('/') ? path : `/${path}`;
    return `https://${domain}${normalized}`;
}

export function productUrl(itemId: string, country: WalmartCountryCode = 'US', slug = 'product'): string {
    // Walmart PDP format: /ip/SLUG/ID  or /ip/ID
    const id = String(itemId).replace(/[^0-9]/g, '');
    return buildWalmartUrl(`/ip/${slug}/${id}`, country);
}

export function searchUrl(keyword: string, country: WalmartCountryCode = 'US', page = 1): string {
    const params = new URLSearchParams({ q: keyword, page: String(page) });
    return buildWalmartUrl(`/search?${params.toString()}`, country);
}

export function detectCountryFromUrl(url: string): WalmartCountryCode | null {
    try {
        const hostname = new URL(url).hostname.toLowerCase();
        if (hostname.includes('walmart.ca')) return 'CA';
        if (hostname.includes('walmart.com')) return 'US';
    } catch {
        return null;
    }
    return null;
}

export const ALL_COUNTRY_CODES = Object.keys(MARKETPLACES) as WalmartCountryCode[];

// Compatibility aliases used by transitional feature code
export const buildAmazonUrl = buildWalmartUrl;
